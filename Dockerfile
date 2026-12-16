FROM python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    PLAYWRIGHT_BROWSERS_PATH=/opt/browsers DESK_DATA=/data PORT=8080
WORKDIR /app
COPY requirements.txt requirements-phone.txt ./
RUN pip install --no-cache-dir -r requirements-phone.txt
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 \
    && python -m playwright install --with-deps --no-shell chromium \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 1000 desk \
    && install -d -o desk -g desk /data
COPY cloud_server.py mobile_server.py ticket_alert.py checkout.py seats.py dashboard.html ./
COPY assets/ ./assets/
USER desk
EXPOSE 8080
CMD ["python", "cloud_server.py"]
