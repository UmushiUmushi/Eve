FROM python:3.12-slim

WORKDIR /app

# Dependencies and the language model change far less often than the source,
# so they go in their own layers.
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
 && python -m spacy download en_core_web_sm

COPY main.py .

ENV PORT=24000
EXPOSE 24000

RUN useradd --create-home --uid 1000 eve
USER eve

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["python", "-c", "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://localhost:24000/health', timeout=3).status==200 else 1)"]

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "24000"]
