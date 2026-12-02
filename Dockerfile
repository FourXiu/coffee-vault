FROM node:22-alpine AS frontend-build
WORKDIR /web
COPY web/package.json ./
RUN npm install --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
COPY server/ ./
COPY --from=frontend-build /web/dist /web/dist
ENV COFFEE_DATA_DIR=/data
EXPOSE 8000
CMD ["python", "main.py"]
