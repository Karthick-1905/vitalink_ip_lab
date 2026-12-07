# VitaLink

VitaLink is a multi-hospital backend API and cross-platform app for managing oral anticoagulation therapy (such as Warfarin or Acitrom). It lets patients upload INR blood-test PDFs or images, log daily doses, and report side effects, while letting doctors review lab results, update weekly dosage plans, and schedule follow-ups. A backend developer would use this project to get a working clinical tracking system out of the box—complete with strict data separation between hospitals, revocable login sessions, role-based admin controls, file upload checks, and scheduled medication reminders—without building healthcare authentication and audit logging from scratch.

---

## Prerequisites

- **Node.js** `24.x` (matches CI and Docker builds) and `npm`
- **MongoDB** `7.0+` running as a replica set (or MongoDB Atlas) for multi-step database updates
- **Redis** `7.x` (message broker for background notification jobs, live update streams, and shared rate limits; optional if running basic local API requests only)
- **Docker** (recommended for running local MongoDB and Redis quickly)
- **Flutter** `3.44.8+` / **Dart** `>= 3.8.1` *(optional, only needed if you want to run the web/mobile client)*

---

## Quickstart

### 1. Start MongoDB (replica set) and Redis with Docker

```bash
docker run -d --name vitalink-mongo -p 127.0.0.1:27017:27017 mongo:7.0 --replSet rs0 --bind_ip_all
sleep 3
docker exec vitalink-mongo mongosh --quiet --eval "rs.initiate({_id:'rs0',members:[{_id:0,host:'127.0.0.1:27017'}]})"

docker run -d --name vitalink-redis -p 127.0.0.1:6379:6379 redis:7-alpine
```

### 2. Install, configure, build, and start the API

```bash
cd backend
npm ci

export NODE_ENV=development
export PORT=3000
export MONGO_URI="mongodb://127.0.0.1:27017/VitaLink?replicaSet=rs0"
export REDIS_URL="redis://127.0.0.1:6379"
export JWT_SECRET="local-dev-jwt-secret-change-me"
export ADMIN_TOTP_ENCRYPTION_KEY="local-dev-totp-key-32-bytes-long"
export DISABLE_ADMIN_MFA=true
export MALWARE_SCAN_ENABLED=false

npm run build
npm start
```

### 3. Verify the server and call an endpoint

In another terminal:

```bash
# Check server health
curl -s http://127.0.0.1:3000/health/live

# List top-level API routes under /api/v1
curl -s http://127.0.0.1:3000/api/v1

# Sign in (replace with a seeded user's login_id and password)
curl -s -X POST http://127.0.0.1:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"login_id":"admin@example.com","password":"YourPassword123!"}'
```

To create an initial platform admin user in your local database:

```bash
cd backend
npm run bootstrap:admin:prod
```

---

## Top 3 Configuration Options

All configuration lives in environment variables (see [`backend/.env.example`](backend/.env.example) for the full list):

1. **`MONGO_URI`** *(required in staging/production)*
   The MongoDB connection string. Local runs default to `mongodb://localhost:27017/VitaLink`, though using `?replicaSet=rs0` (or Atlas) is recommended so multi-document writes stay consistent.
2. **`JWT_SECRET`** *(required in staging/production)*
   The signing key for short-lived JWT access tokens. Access tokens are also checked against saved session records in MongoDB, so sessions can be revoked right away on logout or password change.
3. **`REDIS_URL`** *(recommended)*
   The connection URL for **Redis**, which acts as the message broker for queued notification delivery, live Server-Sent Event (SSE) updates, and shared API rate limiting. Leave it empty during simple local API testing if you do not need background push delivery.

---

## Project Structure

```text
.
├── backend/       # Express 5 + TypeScript API, MongoDB models, Redis jobs, Jest tests
├── frontend/      # Flutter app (Android, iOS, Web) for patients, doctors, and admins
├── deploy/        # Nginx + Docker Compose blue/green production setup and scripts
├── docs/          # Architecture, API OpenAPI spec, data models, and runbooks
└── scripts/       # Documentation checks and shared frontend/backend property sync tools
```

- **Main backend entry point:** [`backend/src/server.ts`](backend/src/server.ts) (connects MongoDB, starts background jobs/schedulers, and listens on `PORT`) and [`backend/src/app.ts`](backend/src/app.ts) (sets up security headers, CORS, rate limits, health checks, and `/api/v1` routes).

---

## Full Documentation

For full API specs, data schemas, and security details, see:
**[Full Documentation](https://docs.example.com)** *(replace with your hosted documentation URL, or open [`docs/index.md`](docs/index.md) locally).*
