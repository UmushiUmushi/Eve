import pytest
from httpx import ASGITransport, AsyncClient

from main import app


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def client():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


@pytest.mark.anyio
async def test_health(client: AsyncClient):
    resp = await client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"


@pytest.mark.anyio
async def test_basic_english_event(client: AsyncClient):
    resp = await client.post("/parse", json={"text": "Game Night\nBring snacks!"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["title"] != ""
    assert data["confidence"]["title"] is True


@pytest.mark.anyio
async def test_title_location_disambiguation(client: AsyncClient):
    """The core test: spaCy should distinguish title from location."""
    resp = await client.post(
        "/parse",
        json={"text": "Game night at Central Park tomorrow at 7pm"},
    )
    data = resp.json()
    # Title should NOT contain "Central Park"
    assert "Central Park" not in data["title"]
    # Location should contain "Central Park"
    assert "Central Park" in data["location"]
    assert data["confidence"]["location"] is True


@pytest.mark.anyio
async def test_time_parsing_7pm(client: AsyncClient):
    resp = await client.post("/parse", json={"text": "Event at 7pm"})
    data = resp.json()
    assert data["time"] == "19:00"
    assert data["confidence"]["time"] is True


@pytest.mark.anyio
async def test_time_parsing_noon(client: AsyncClient):
    resp = await client.post("/parse", json={"text": "Lunch event at noon"})
    data = resp.json()
    assert data["time"] == "12:00"
    assert data["confidence"]["time"] is True


@pytest.mark.anyio
async def test_time_parsing_midnight(client: AsyncClient):
    resp = await client.post("/parse", json={"text": "Late night at midnight"})
    data = resp.json()
    assert data["time"] == "00:00"
    assert data["confidence"]["time"] is True


@pytest.mark.anyio
async def test_time_range(client: AsyncClient):
    resp = await client.post("/parse", json={"text": "Event 7pm-10pm"})
    data = resp.json()
    assert data["time"] == "19:00-22:00"
    assert data["confidence"]["time"] is True


@pytest.mark.anyio
async def test_time_range_24h(client: AsyncClient):
    resp = await client.post("/parse", json={"text": "Event 10:00-22:00"})
    data = resp.json()
    assert data["time"] == "10:00-22:00"
    assert data["confidence"]["time"] is True


@pytest.mark.anyio
async def test_explicit_location_label(client: AsyncClient):
    resp = await client.post(
        "/parse", json={"text": "Party\nlocation: 123 Main St"}
    )
    data = resp.json()
    assert data["location"] == "123 Main St"
    assert data["confidence"]["location"] is True


@pytest.mark.anyio
async def test_where_label(client: AsyncClient):
    resp = await client.post(
        "/parse", json={"text": "Event\nwhere: The Park"}
    )
    data = resp.json()
    assert data["location"] == "The Park"
    assert data["confidence"]["location"] is True


@pytest.mark.anyio
async def test_at_time_not_location(client: AsyncClient):
    """'at 7pm' should NOT be confused as a location."""
    resp = await client.post("/parse", json={"text": "Dinner at 7pm"})
    data = resp.json()
    # Location should be empty — "7pm" is a time, not a place
    assert "7pm" not in data["location"]
    assert "7" not in data["location"]


@pytest.mark.anyio
async def test_possessive_location(client: AsyncClient):
    resp = await client.post(
        "/parse",
        json={
            "text": "Party at my place tomorrow",
            "display_name": "Jordan",
        },
    )
    data = resp.json()
    assert "Jordan" in data["location"]
    assert data["confidence"]["location"] is True


@pytest.mark.anyio
async def test_default_title(client: AsyncClient):
    resp = await client.post("/parse", json={"text": "<@&123456>"})
    data = resp.json()
    assert data["title"] == "Event"
    assert data["confidence"]["title"] is False


@pytest.mark.anyio
async def test_default_time(client: AsyncClient):
    resp = await client.post("/parse", json={"text": "Party sometime"})
    data = resp.json()
    assert data["time"] == "18:00"
    assert data["confidence"]["time"] is False


@pytest.mark.anyio
async def test_default_location(client: AsyncClient):
    resp = await client.post(
        "/parse", json={"text": "Casual hangout tomorrow"}
    )
    data = resp.json()
    assert data["location"] == ""
    assert data["confidence"]["location"] is False


@pytest.mark.anyio
async def test_description_not_in_response(client: AsyncClient):
    """Response schema doesn't include description — that's kept on Node side."""
    resp = await client.post("/parse", json={"text": "Game Night"})
    data = resp.json()
    assert "description" not in data


@pytest.mark.anyio
async def test_at_symbol_location(client: AsyncClient):
    resp = await client.post(
        "/parse", json={"text": "Meeting @ Central Library tomorrow"}
    )
    data = resp.json()
    assert "Central Library" in data["location"]


@pytest.mark.anyio
async def test_date_tomorrow(client: AsyncClient):
    resp = await client.post("/parse", json={"text": "Event tomorrow"})
    data = resp.json()
    assert data["confidence"]["date"] is True
    # Should be a valid date string
    assert len(data["date"]) == 10  # YYYY-MM-DD


@pytest.mark.anyio
async def test_title_truncation(client: AsyncClient):
    long_title = "A" * 150
    resp = await client.post("/parse", json={"text": long_title})
    data = resp.json()
    assert len(data["title"]) <= 100


@pytest.mark.anyio
async def test_tonight_resolves_to_today(client: AsyncClient):
    from datetime import datetime
    resp = await client.post("/parse", json={"text": "breakfast tonight"})
    data = resp.json()
    assert data["confidence"]["date"] is True
    assert data["date"] == datetime.now().strftime("%Y-%m-%d")


@pytest.mark.anyio
async def test_tonight_at_explicit_time(client: AsyncClient):
    """Explicit time in the same phrase overrides tonight's default 21:00."""
    from datetime import datetime
    resp = await client.post("/parse", json={"text": "Dinner tonight at 6pm"})
    data = resp.json()
    assert data["date"] == datetime.now().strftime("%Y-%m-%d")
    assert data["time"] == "18:00"
    assert data["confidence"]["date"] is True
    assert data["confidence"]["time"] is True


@pytest.mark.anyio
async def test_time_range_with_to(client: AsyncClient):
    resp = await client.post("/parse", json={"text": "Event 7pm to 8pm"})
    data = resp.json()
    assert data["time"] == "19:00-20:00"
    assert data["confidence"]["time"] is True


@pytest.mark.anyio
async def test_time_range_with_until(client: AsyncClient):
    resp = await client.post(
        "/parse", json={"text": "Event 6pm at the park until 10pm"}
    )
    data = resp.json()
    assert data["time"] == "18:00-22:00"
    assert data["confidence"]["time"] is True


@pytest.mark.anyio
async def test_bare_time_is_today(client: AsyncClient):
    """Trust parsedatetime: a bare time phrase yields today's date."""
    from datetime import datetime
    resp = await client.post("/parse", json={"text": "Event at 8pm"})
    data = resp.json()
    assert data["date"] == datetime.now().strftime("%Y-%m-%d")
    assert data["time"] == "20:00"
    assert data["confidence"]["date"] is True
    assert data["confidence"]["time"] is True


@pytest.mark.anyio
async def test_health_reports_model_and_debug_state(client: AsyncClient):
    resp = await client.get("/health")
    data = resp.json()
    assert data["status"] == "ok"
    assert data["model"]
    # /debug is a development tool and must stay off unless EVE_DEBUG is set.
    assert data["debug"] is False


@pytest.mark.anyio
async def test_debug_endpoint_is_not_exposed_by_default(client: AsyncClient):
    resp = await client.post("/debug", json={"text": "Game night"})
    assert resp.status_code == 404


@pytest.mark.anyio
async def test_overnight_range_is_returned_as_given(client: AsyncClient):
    """The Node side rolls the end onto the next day; the parser just reports it."""
    resp = await client.post("/parse", json={"text": "Party 10pm-2am"})
    data = resp.json()
    assert data["time"] == "22:00-02:00"


@pytest.mark.anyio
async def test_empty_text_does_not_error(client: AsyncClient):
    resp = await client.post("/parse", json={"text": ""})
    assert resp.status_code == 200
    data = resp.json()
    assert data["confidence"]["title"] is False


@pytest.mark.anyio
async def test_invalid_timezone_falls_back(client: AsyncClient):
    resp = await client.post("/parse", json={"text": "Event tomorrow at 7pm", "timezone": "Mars/Olympus"})
    assert resp.status_code == 200
    assert resp.json()["time"] == "19:00"
