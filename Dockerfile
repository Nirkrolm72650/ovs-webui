FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    OVS_DB_SOCK="unix:/var/run/openvswitch/db.sock"

# Installation des outils réseau clients uniquement (pas de démon OVS dans le conteneur)
RUN apt-get update && apt-get install -y --no-install-recommends \
    openvswitch-switch \
    iproute2 \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app/ ./app/

# Le port 8088 est exposé (modifiable via variable d'environnement)
EXPOSE 8088

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8088"]