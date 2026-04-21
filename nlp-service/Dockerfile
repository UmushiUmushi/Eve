FROM python:3.12-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN python -m spacy download en_core_web_sm

COPY . .

ENV PORT=24000
EXPOSE 24000

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "24000"]
