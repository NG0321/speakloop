# SpeakLoop backend image for Back4app Containers.
# backend/ and data/ stay as siblings so pipeline modules keep resolving
# project-root files via Path(__file__).resolve().parents[3] / "data".
FROM python:3.11-slim

WORKDIR /app

# Install dependencies first so source edits reuse the cached layer.
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

# Copy the backend package (app/) and the data files it reads at runtime.
COPY backend/ /app/backend/
COPY data/ /app/data/

# uvicorn must resolve `app.main` from the backend directory.
WORKDIR /app/backend

EXPOSE 7860

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "7860"]
