import logging
import os
import re
from datetime import datetime, timedelta
from typing import Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import parsedatetime
import spacy
from fastapi import FastAPI
from pydantic import BaseModel

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("eve-nlp")

# The /debug endpoint dumps a full linguistic analysis of arbitrary text. It is
# a development tool, so it is only registered when explicitly enabled.
DEBUG_ENABLED = os.environ.get("EVE_DEBUG", "").lower() in ("1", "true", "yes")

app = FastAPI(title="Eve NLP Service")

_nlp = spacy.load("en_core_web_sm")
_cal = parsedatetime.Calendar()


# --- Request / Response models ---


class ParseRequest(BaseModel):
    text: str
    timezone: Optional[str] = None
    display_name: Optional[str] = None


class Confidence(BaseModel):
    title: bool
    date: bool
    time: bool
    location: bool


class ParseResponse(BaseModel):
    title: str
    date: str
    time: str
    location: str
    confidence: Confidence


# --- Preprocessing ---

_MENTION_RE = re.compile(r"<@&?\d+>")
# Plain role/user mentions ("@EventRole"). Anchored to start-of-string or whitespace
# so email addresses aren't mangled. Covers @everyone / @here structurally.
_PLAIN_MENTION_RE = re.compile(r"(^|\s)@\w+")
_URL_RE = re.compile(r"https?://\S+")

# Split hyphenated time ranges ("7pm-10pm") so spaCy NER can see both endpoints.
_HYPHEN_RANGE_RE = re.compile(
    r"(\d+(?::\d+)?\s*(?:am|pm)?)\s*([-–])\s*(\d+(?::\d+)?\s*(?:am|pm)?)",
    re.IGNORECASE,
)


def _clean_text(text: str) -> str:
    text = _MENTION_RE.sub("", text)
    text = _PLAIN_MENTION_RE.sub(r"\1", text)
    text = _URL_RE.sub("", text)
    text = _HYPHEN_RANGE_RE.sub(r"\1 \2 \3", text)
    return text.strip()


# --- Small shared helpers ---

# GPE/LOC/FAC are unambiguous places. ORG is often a place-name (Hidden Bean) but
# also often an event-name (Worldbuilding Night), so we don't use it as standalone
# evidence of location — the PP rule picks up ORG place-names via their PROPN chain.
LOCATION_NER_LABELS = {"GPE", "LOC", "FAC"}

# Non-temporal, non-location entity categories whose span is usually the event
# name itself (e.g. "Worldbuilding Night" → ORG). When the title-picker lands
# inside one of these, we use the full entity span as the title text.
TITLE_NER_LABELS = {"ORG", "PERSON", "WORK_OF_ART", "EVENT", "PRODUCT", "NORP"}

# Purpose/invitation prepositions — their pobj is usually the event subject,
# not a place. Keeping this tiny list lets us distinguish "at The Hidden Bean"
# (locative) from "for Worldbuilding Night" (invitation-frame).
_PURPOSE_PREPS = {"for", "to", "about", "of"}

# Format-based time detection for tokens spaCy fails to tag (e.g. "6:30pm" fused).
_TIME_FORMAT_RE = re.compile(
    r"^\d{1,2}(?::\d{2})?\s*(?:am|pm)$|^\d{1,2}:\d{2}$",
    re.IGNORECASE,
)


def _now_in(timezone: Optional[str]) -> datetime:
    if timezone:
        try:
            return datetime.now(ZoneInfo(timezone)).replace(tzinfo=None)
        except ZoneInfoNotFoundError:
            pass
    return datetime.now()


def _governing_verb(token):
    """Walk up the dependency tree until a VERB. Returns None if none found."""
    cur = token.head
    depth = 0
    while cur.head is not cur and cur.pos_ != "VERB" and depth < 10:
        cur = cur.head
        depth += 1
    return cur if cur.pos_ == "VERB" else None


def _clause_indices(token) -> set[int]:
    """Token indices forming `token`'s clause — governing verb's subtree, or token's own."""
    gv = _governing_verb(token)
    root = gv if gv is not None else token
    return {t.i for t in root.subtree}


def _capitalize(s: str) -> str:
    if not s:
        return s
    return s[0].upper() + s[1:]


def _format_date(d: datetime) -> str:
    return f"{d.year}-{d.month:02d}-{d.day:02d}"


def _replace_possessives(location: str, display_name: Optional[str]) -> str:
    if not location or not display_name:
        return location
    result = location
    result = re.sub(r"\bmy\b", f"{display_name}'s", result, flags=re.IGNORECASE)
    result = re.sub(r"\bmine\b", f"{display_name}'s", result, flags=re.IGNORECASE)
    result = re.sub(r"\bour\b", f"{display_name}'s", result, flags=re.IGNORECASE)
    result = re.sub(r"('s|'s)\s+(\w+)('s|'s)", r"'s \2", result)
    return result


# --- Phase A: classify tokens into date/time/location buckets ---


def _has_place_signal(token) -> bool:
    """Token's subtree looks place-like: has a place NER, PROPN, CARDINAL, or possessive."""
    for sub in token.subtree:
        if sub.ent_type_ in LOCATION_NER_LABELS:
            return True
        if sub.pos_ == "PROPN":
            return True
        if sub.ent_type_ == "CARDINAL":
            return True
        if sub.dep_ == "poss":
            return True
    return False


def _classify_times(doc) -> set[int]:
    time_idx: set[int] = set()

    # Format-based detection — catches tokens spaCy left untagged ("6:30pm" fused).
    for t in doc:
        if _TIME_FORMAT_RE.match(t.text):
            time_idx.add(t.i)

    # Separated meridiem pairs: a digit-bearing token directly followed by an am/pm
    # token. spaCy sometimes absorbs "9am" into a larger DATE span and drops the
    # TIME label; the meridiem marker itself is structural, not a word-list.
    for i in range(1, len(doc)):
        t = doc[i]
        if t.text.lower() not in ("am", "pm"):
            continue
        prev = doc[i - 1]
        if prev.like_num or any(c.isdigit() for c in prev.text):
            time_idx.add(prev.i)
            time_idx.add(t.i)

    # NER TIME entities: keep only those structurally positioned as temporal
    # modifiers — digit-bearing, pp-pobj ("at midnight"), or npadvmod ("tonight").
    # This drops noun-phrase entities like "Late night" (root dep=ROOT) which spaCy
    # tags TIME but which are really the event title.
    for ent in doc.ents:
        if ent.label_ != "TIME":
            continue
        has_digit = any(c.isdigit() for c in ent.text)
        root = ent.root
        is_pp_pobj = root.dep_ == "pobj" and root.head.pos_ == "ADP"
        is_npadvmod = root.dep_ == "npadvmod"
        if has_digit or is_pp_pobj or is_npadvmod:
            for t in ent:
                time_idx.add(t.i)

    # Promote numeric tokens reachable via a prep/appos chain from a TIME token.
    # Handles "6:30 till like 10" where `10` is CARDINAL but structurally the range end.
    for t in doc:
        if t.i in time_idx:
            continue
        numlike = t.ent_type_ == "CARDINAL" or t.pos_ == "NUM" or t.like_num
        if not numlike:
            continue
        cur = t.head
        depth = 0
        while depth < 8 and cur.head is not cur:
            if cur.i in time_idx or cur.ent_type_ == "TIME":
                time_idx.add(t.i)
                break
            if cur.dep_ not in ("prep", "appos", "pobj") and cur.pos_ not in ("ADP", "SCONJ"):
                break
            cur = cur.head
            depth += 1

    # Cluster expansion: for each seed time token, climb through prep/conj chains
    # to the highest still-prep-like ancestor, then sweep its subtree for
    # digit-bearing tokens. Covers sibling-pobj ranges like
    # "from 6:30pm till like 10" where "6:30pm" and "10" are pobjs of sister
    # preps and don't share a direct head.
    date_ents = {t.i for t in doc if t.ent_type_ == "DATE"}
    for seed_idx in list(time_idx):
        seed = doc[seed_idx]
        top = seed
        cur = seed.head
        depth = 0
        while depth < 8 and cur is not top:
            is_preplike = (
                cur.dep_ in ("prep", "pobj", "appos", "conj")
                or cur.pos_ in ("ADP", "SCONJ")
            )
            if not is_preplike:
                break
            top = cur
            cur = cur.head
            depth += 1
        if top is seed:
            continue
        for t in top.subtree:
            if t.i in time_idx or t.i in date_ents:
                continue
            if t.like_num or any(c.isdigit() for c in t.text):
                time_idx.add(t.i)

    return time_idx


def _classify_dates(doc) -> set[int]:
    return {t.i for t in doc if t.ent_type_ == "DATE"}


def _classify_locations(doc, time_idx: set[int], date_idx: set[int]) -> set[int]:
    loc_idx: set[int] = set()

    def _add_subtree(token):
        """Collect `token`'s subtree, stopping at appos boundaries (which open a new phrase)."""
        stack = [(token, True)]
        while stack:
            t, is_root = stack.pop()
            if not is_root and t.dep_ == "appos":
                continue
            if t.i not in time_idx and t.i not in date_idx:
                loc_idx.add(t.i)
            for c in t.children:
                stack.append((c, False))

    # (a) Direct place-NER entities. Skip when the entity's syntactic root is the
    # sentence ROOT — a place-NER sitting at the top of the parse tree is almost
    # always the event name (e.g. "Hackathon" tagged GPE), not a location.
    for ent in doc.ents:
        if ent.label_ not in LOCATION_NER_LABELS:
            continue
        if ent.root.dep_ == "ROOT":
            continue
        for t in ent:
            if t.i not in time_idx and t.i not in date_idx:
                loc_idx.add(t.i)

    # (b) PP whose pobj subtree is place-like (possessive "my place", PROPN chain, etc.).
    # Skip purpose preps ("for X", "to X") — those introduce an event subject, not a place.
    for t in doc:
        if t.pos_ != "ADP" or t.dep_ != "prep":
            continue
        if t.text.lower() in _PURPOSE_PREPS:
            continue
        for child in t.children:
            if child.dep_ != "pobj":
                continue
            if child.i in time_idx or child.i in date_idx:
                continue
            if _has_place_signal(child):
                _add_subtree(child)

    # (c) "<label>: <value>" — colon token whose ancestor chain has an appos with place signal
    for t in doc:
        if t.text != ":":
            continue
        current = t.head
        for _ in range(3):
            for c in current.children:
                if c.dep_ == "appos" and _has_place_signal(c):
                    _add_subtree(c)
            if current.head is current:
                break
            current = current.head

    # (d) "@ <Place>" — at-symbol followed by a PROPN chain
    for t in doc:
        if t.text != "@":
            continue
        j = t.i + 1
        while j < len(doc) and doc[j].pos_ == "PROPN":
            if j not in time_idx and j not in date_idx:
                loc_idx.add(j)
            j += 1

    return loc_idx


# --- Phase B: pick the title ---

_DEP_PRIORITY = {
    "ROOT": 0,
    "nsubj": 1,
    "dobj": 2,
    "attr": 3,
    "appos": 4,
    "conj": 5,
    "npadvmod": 6,
    "pobj": 7,
}


def _title_chunk_text(token) -> str:
    """Expand a title token leftward through its full `compound` descendant chain."""
    left = token.i
    seen = {token.i}
    stack = [token]
    while stack:
        t = stack.pop()
        for c in t.children:
            if c.dep_ != "compound" or c.i in seen:
                continue
            seen.add(c.i)
            if c.i < left:
                left = c.i
            stack.append(c)
    return token.doc[left : token.i + 1].text


def _compound_head(token):
    """Walk a `compound`-dep token up to the head of its compound chain."""
    seen = {token.i}
    while token.dep_ == "compound" and token.head.i not in seen:
        seen.add(token.head.i)
        token = token.head
    return token


def _is_purpose_pobj(token) -> bool:
    """Pobj of a purpose prep ("for Jenna", "to beginners") — invitation target,
    not the event subject. Uses the existing locative-vs-purpose preposition split."""
    if token.dep_ != "pobj":
        return False
    head = token.head
    return head.pos_ == "ADP" and head.text.lower() in _PURPOSE_PREPS


def _pick_title(doc, date_idx, time_idx, loc_idx):
    strict: list = []
    relaxed: list = []
    seen = set()
    for t in doc:
        if t.pos_ not in ("NOUN", "PROPN"):
            continue
        # Collapse compound tokens to their chain head — "D&D session" picks
        # "session", not "D&D", so we can expand back out via compound descendants.
        cand = _compound_head(t)
        if cand.i in seen:
            continue
        if cand.i in date_idx or cand.i in time_idx or cand.i in loc_idx:
            continue
        if cand.is_stop:
            continue
        # Must contain at least one letter — drops pure-emoji PROPN tokens
        # (spaCy tags standalone emoji as PROPN) and pure-digit fallbacks.
        if not any(c.isalpha() for c in cand.text):
            continue
        seen.add(cand.i)
        # Pobjs of purpose preps ("for Jenna") are usually the invitation target,
        # not the event — prefer a non-purpose candidate when one exists. But in
        # phrasings like "Join us for Board Game Bonanza" the pobj IS the event,
        # so we keep it as a fallback rather than excluding outright.
        relaxed.append(cand)
        if not _is_purpose_pobj(cand):
            strict.append(cand)

    candidates = strict or relaxed
    if not candidates:
        return None

    def key(t):
        pos_rank = 0 if t.pos_ == "PROPN" else 1
        dep_rank = _DEP_PRIORITY.get(t.dep_, 99)
        return (pos_rank, dep_rank, t.i)

    candidates.sort(key=key)
    return candidates[0]


# --- Phase C + D: fill from title clause, cascade missing attributes ---


def _resolve_buckets(doc, title_token, date_idx, time_idx, loc_idx):
    """Select final date/time/location index sets, cascading missing ones across clauses."""
    title_clause = _clause_indices(title_token) | {title_token.i}

    result_date = date_idx & title_clause
    result_time = time_idx & title_clause
    result_loc = loc_idx & title_clause

    missing: dict[str, set[int]] = {}
    if not result_date and date_idx:
        missing["date"] = date_idx
    if not result_time and time_idx:
        missing["time"] = time_idx
    if not result_loc and loc_idx:
        missing["location"] = loc_idx

    if missing:
        best_clause = None
        best_count = 0
        for sent in doc.sents:
            clause = {t.i for t in sent.root.subtree}
            if clause == title_clause:
                continue
            count = sum(1 for b in missing.values() if clause & b)
            if count > best_count:
                best_clause = clause
                best_count = count

        if best_clause:
            if "date" in missing:
                inter = missing["date"] & best_clause
                if inter:
                    result_date = inter
                    del missing["date"]
            if "time" in missing:
                inter = missing["time"] & best_clause
                if inter:
                    result_time = inter
                    del missing["time"]
            if "location" in missing:
                inter = missing["location"] & best_clause
                if inter:
                    result_loc = inter
                    del missing["location"]

        # For anything still missing, fall back to first-occurrence (full bucket).
        if "date" in missing:
            result_date = missing["date"]
        if "time" in missing:
            result_time = missing["time"]
        if "location" in missing:
            result_loc = missing["location"]

    return result_date, result_time, result_loc


# --- Phase E: resolve temporal (date + time jointly) ---

# Meridiem detected only when adjacent to a digit (so "games" doesn't match "am").
_MERIDIEM_RE = re.compile(r"\d\s*(am|pm)\b", re.IGNORECASE)
# Extract the leading time-like fragment from a possibly-noisy span ("9 or so" → "9").
_TIME_LEAD_RE = re.compile(r"^\s*(\d{1,2}(?::\d{1,2})?)(\s*(?:am|pm))?", re.IGNORECASE)

# parsedatetime flags
_PDT_DATE = 1
_PDT_TIME = 2
_PDT_DATETIME = 3


def _parse_time(text: str, now: datetime) -> Optional[str]:
    text = text.strip()
    dt, flag = _cal.parseDT(text, sourceTime=now)
    if flag in (_PDT_TIME, _PDT_DATETIME):
        return f"{dt.hour:02d}:{dt.minute:02d}"
    # Fallback: extract leading digit/meridiem pattern ("9 or so" → "9").
    m = _TIME_LEAD_RE.match(text)
    if not m:
        return None
    h = int(m.group(1).split(":")[0])
    mn = int(m.group(1).split(":")[1]) if ":" in m.group(1) else 0
    meridiem = (m.group(2) or "").strip().lower()
    if meridiem == "pm" and h < 12:
        h += 12
    elif meridiem == "am" and h == 12:
        h = 0
    if 0 <= h < 24 and 0 <= mn < 60:
        return f"{h:02d}:{mn:02d}"
    return None


def _extract_time_atoms(doc, time_idx: set[int]) -> list[tuple[int, int]]:
    """Contiguous spans of time-bucket tokens anchored by a digit-bearing token.

    Adjacent non-digit time-bucket tokens (e.g. ``pm`` following ``7``) are absorbed
    into the atom so the atom text carries its meridiem. Used to detect ranges
    without a connective word list — two atoms means first..last range.
    """
    sorted_idx = sorted(time_idx)
    atoms: list[tuple[int, int]] = []
    i = 0
    while i < len(sorted_idx):
        idx = sorted_idx[i]
        t = doc[idx]
        if not (t.like_num or ":" in t.text):
            i += 1
            continue
        start = idx
        end = idx + 1
        j = i + 1
        while j < len(sorted_idx):
            nxt_idx = sorted_idx[j]
            if nxt_idx != end:
                break
            nxt = doc[nxt_idx]
            if nxt.like_num or ":" in nxt.text:
                break
            end = nxt_idx + 1
            j += 1
        atoms.append((start, end))
        i = j
    return atoms


def _resolve_temporal(
    doc,
    date_idx: set[int],
    time_idx: set[int],
    tz: Optional[str],
) -> tuple[str, str, bool, bool]:
    """Resolve date and time jointly via a single parsedatetime call over the
    concatenated DATE+TIME entity text. Range detection runs independently off
    digit-anchored time atoms so connectives ("to", "till", "-") don't need to
    be enumerated.
    """
    now = _now_in(tz)
    tomorrow = now + timedelta(days=1)

    all_idx = date_idx | time_idx
    ents = sorted(
        (
            e for e in doc.ents
            if e.label_ in ("DATE", "TIME") and any(t.i in all_idx for t in e)
        ),
        key=lambda e: e.start,
    )

    if not ents:
        return _format_date(tomorrow), "18:00", False, False

    joint_text = " ".join(e.text for e in ents)
    dt, flag = _cal.parseDT(joint_text, sourceTime=now)

    # --- Time ---
    time_str: Optional[str] = None
    atoms = _extract_time_atoms(doc, time_idx)

    if len(atoms) >= 2:
        first_text = doc[atoms[0][0] : atoms[0][1]].text
        last_text = doc[atoms[-1][0] : atoms[-1][1]].text
        # Meridiem inheritance: if one end has am/pm and the other doesn't,
        # borrow it so "7 to 8pm" resolves both endpoints correctly.
        if not _MERIDIEM_RE.search(last_text):
            m = _MERIDIEM_RE.search(first_text)
            if m:
                last_text = f"{last_text} {m.group(1)}"
        if not _MERIDIEM_RE.search(first_text):
            m = _MERIDIEM_RE.search(last_text)
            if m:
                first_text = f"{first_text} {m.group(1)}"
        t1 = _parse_time(first_text, now)
        t2 = _parse_time(last_text, now)
        if t1 and t2:
            time_str = f"{t1}-{t2}"
        elif t1:
            time_str = t1
    elif len(atoms) == 1:
        atom_text = doc[atoms[0][0] : atoms[0][1]].text
        time_str = _parse_time(atom_text, now)

    time_conf = time_str is not None
    if time_str is None:
        if flag in (_PDT_TIME, _PDT_DATETIME):
            time_str = f"{dt.hour:02d}:{dt.minute:02d}"
            time_conf = True
        else:
            time_str = "18:00"
            time_conf = False

    # --- Date ---
    if flag in (_PDT_DATE, _PDT_TIME, _PDT_DATETIME):
        date_str = _format_date(dt)
        date_conf = True
    else:
        date_str = _format_date(tomorrow)
        date_conf = False

    return date_str, time_str, date_conf, time_conf


# --- Location text assembly ---


def _resolve_location(doc, loc_indices: set[int], display_name: Optional[str]) -> tuple[str, bool]:
    if not loc_indices:
        return "", False

    sorted_idx = sorted(loc_indices)
    # Break into contiguous runs; pick the longest.
    runs: list[tuple[int, int]] = []
    start = prev = sorted_idx[0]
    for i in sorted_idx[1:]:
        if i - prev > 1:
            runs.append((start, prev + 1))
            start = i
        prev = i
    runs.append((start, prev + 1))
    best = max(runs, key=lambda r: r[1] - r[0])
    text = doc[best[0] : best[1]].text.strip(" ,.")
    text = _capitalize(text)
    text = _replace_possessives(text, display_name)
    return text, True


# --- Title text ---


def _resolve_title(title_token) -> tuple[str, bool]:
    if title_token is None:
        return "Event", False
    # If the picked token sits inside a title-like NER span ("Worldbuilding Night"
    # tagged ORG), use the entity text — the span carries tokens the compound
    # expansion can't reach (e.g. a VERB-tagged head like "Worldbuilding").
    text = None
    for ent in title_token.doc.ents:
        if ent.start <= title_token.i < ent.end and ent.label_ in TITLE_NER_LABELS:
            text = ent.text
            break
    if text is None:
        text = _title_chunk_text(title_token)
    text = text.strip()
    if len(text) < 2:
        return "Event", False
    if len(text) > 100:
        text = text[:100]
    return _capitalize(text), True


# --- API endpoints ---


@app.post("/parse", response_model=ParseResponse)
async def parse_event(request: ParseRequest) -> ParseResponse:
    cleaned = _clean_text(request.text)
    doc = _nlp(cleaned)

    time_idx = _classify_times(doc)
    date_idx = _classify_dates(doc)
    loc_idx = _classify_locations(doc, time_idx, date_idx)

    title_token = _pick_title(doc, date_idx, time_idx, loc_idx)

    if title_token is not None:
        _, _, final_loc = _resolve_buckets(
            doc, title_token, date_idx, time_idx, loc_idx
        )
    else:
        final_loc = loc_idx

    # Temporal resolution uses the full classifier output, not clause-narrowed
    # indices. Weird spaCy parses (e.g. a digit becoming ROOT) can shrink the
    # title clause to drop half a time range; the resolver handles multi-sentence
    # disambiguation internally via parsedatetime on the concatenated entity text.
    title, title_conf = _resolve_title(title_token)
    date_str, time_str, date_conf, time_conf = _resolve_temporal(
        doc, date_idx, time_idx, request.timezone
    )
    loc_str, loc_conf = _resolve_location(doc, final_loc, request.display_name)

    # Deliberately logs only the shape of the result, never the input text.
    logger.info(
        "parsed chars=%d title=%s date=%s time=%s location=%s",
        len(request.text),
        title_conf,
        date_conf,
        time_conf,
        loc_conf,
    )

    return ParseResponse(
        title=title,
        date=date_str,
        time=time_str,
        location=loc_str,
        confidence=Confidence(
            title=title_conf,
            date=date_conf,
            time=time_conf,
            location=loc_conf,
        ),
    )


class DebugRequest(BaseModel):
    text: str


async def debug_parse(request: DebugRequest):
    """Shows how spaCy classifies every token, entity, and noun chunk."""
    doc = _nlp(request.text)

    tokens = [
        {
            "text": t.text,
            "pos": t.pos_,
            "dep": t.dep_,
            "head": t.head.text,
            "ent_type": t.ent_type_ or None,
            "is_stop": t.is_stop,
            "like_num": t.like_num,
        }
        for t in doc
    ]

    entities = [
        {"text": ent.text, "label": ent.label_, "start": ent.start, "end": ent.end}
        for ent in doc.ents
    ]

    noun_chunks = [
        {
            "text": chunk.text,
            "root": chunk.root.text,
            "root_pos": chunk.root.pos_,
            "root_dep": chunk.root.dep_,
            "root_head": chunk.root.head.text,
        }
        for chunk in doc.noun_chunks
    ]

    sentences = [
        {
            "text": sent.text,
            "root": sent.root.text if sent.root else None,
            "root_dep": sent.root.dep_ if sent.root else None,
        }
        for sent in doc.sents
    ]

    return {
        "model": _nlp.meta["name"],
        "tokens": tokens,
        "entities": entities,
        "noun_chunks": noun_chunks,
        "sentences": sentences,
    }


if DEBUG_ENABLED:
    app.post("/debug")(debug_parse)
    logger.warning("EVE_DEBUG is set — /debug endpoint is exposed")


@app.get("/health")
async def health():
    return {"status": "ok", "model": _nlp.meta["name"], "debug": DEBUG_ENABLED}
