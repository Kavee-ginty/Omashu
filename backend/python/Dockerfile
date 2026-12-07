FROM python:3.13-slim
WORKDIR /srv/backend
COPY python/requirements.txt python/requirements.txt
RUN pip install --no-cache-dir -r python/requirements.txt && useradd --create-home api
COPY migrations migrations
COPY python/omashu python/omashu
USER api
WORKDIR /srv/backend/python
EXPOSE 8080
CMD ["uvicorn", "omashu.main:app", "--host", "0.0.0.0", "--port", "8080"]

