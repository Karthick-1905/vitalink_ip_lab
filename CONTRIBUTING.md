# Contributor Onboarding Guide

Welcome to the VitaLink team! This guide gets your local environment running, shows you how to run tests, points you to the key files in the repo, and helps you avoid the most common early pitfall.

---

## 1. Local Development Setup

### Prerequisites
- **Git**, **Docker** (running), **Node.js 24.x**, and **Python 3.12+**
- **Flutter 3.44.8+** / **Dart >= 3.8.1** *(needed if you work on `frontend/`)*

### Step 1: Clone the repository and start MongoDB + Redis

```bash
git clone <your-repo-url>
cd vitalink_ip_lab

# Start a local single-node MongoDB replica set
docker run -d --name vitalink-local-mongo -p 127.0.0.1:27017:27017 mongo:7.0 --replSet rs0 --bind_ip_all
sleep 3
docker exec vitalink-local-mongo mongosh --quiet --eval "rs.initiate({_id:'rs0',members:[{_id:0,host:'127.0.0.1:27017'}]})"

# Start local Redis (message broker for notifications, live streams, and rate limits)
docker run -d --name vitalink-local-redis -p 127.0.0.1:6379:6379 redis:7-alpine
```

### Step 2: Build and run the backend

> **Note:** Use `export` environment variables (or a safe local `.env`) pointing to `127.0.0.1:27017`. Do not assume an existing `backend/.env` uses a local database—it may point to a shared environment.

```bash
cd backend
npm ci

export NODE_ENV=development
export PORT=3000
export MONGO_URI="mongodb://127.0.0.1:27017/VitaLink_local?replicaSet=rs0"
export REDIS_URL="redis://127.0.0.1:6379"
export JWT_SECRET="local-dev-only-secret"
export ADMIN_TOTP_ENCRYPTION_KEY="local-dev-admin-totp-key-32bytes"
export DISABLE_ADMIN_MFA=true
export CORS_ALLOWED_ORIGINS="http://127.0.0.1:7357,http://localhost:7357"
export MALWARE_SCAN_ENABLED=false
export NOTIFICATION_DELIVERY_ENABLED=false
export FCM_ENABLED=false

npm run build
npm start
```

Check that the server responds:

```bash
curl -s http://127.0.0.1:3000/health/live
```

### Step 3: Run the Flutter frontend (optional)

In a new terminal:

```bash
cd frontend
flutter pub get
flutter run -d web-server \
  --web-hostname 127.0.0.1 \
  --web-port 7357 \
  --dart-define=API_BASE_URL=http://127.0.0.1:3000 \
  --dart-define=API_PATH_PREFIX=/api/v1
```

Then open `http://127.0.0.1:7357` in your browser.

---

## 2. Running Tests & Checks

### Backend Tests (requires Docker running)
The backend uses Jest and spins up temporary MongoDB containers for database tests:

```bash
cd backend
npm run lint:openapi   # Validate the OpenAPI contract
npm run build          # Compile TypeScript and rewrite path aliases
npm test               # Run the Jest suite (use `npx jest --coverage` for CI parity)
```

### Frontend Tests

```bash
cd frontend
python3 ../scripts/properties/sync.py --check   # Check shared app config parity
flutter analyze                                 # Static lint checks
flutter test                                    # Unit and widget tests
```

### Documentation Checks (run when changing routes, models, or docs)

```bash
# From the repository root
python -m pip install -r requirements-docs.txt
python scripts/docs/validate_docs.py
mkdocs build --strict
```

---

## 3. Top 5 Places to Read First

1. **[`backend/src/app.ts`](backend/src/app.ts) & [`backend/src/server.ts`](backend/src/server.ts)**
   Start here to see how the Express server boots, configures CORS/rate limits/security headers, exposes `/health/live` and `/health/ready`, and mounts `/api/v1`.
2. **[`backend/src/routes/index.ts`](backend/src/routes/index.ts) (and [`backend/src/routes/`](backend/src/routes/))**
   Maps every REST endpoint (`/auth`, `/patient`, `/doctors`, `/admin`, `/statistics`, `/devices`) to validation rules and controllers.
3. **[`backend/src/services/`](backend/src/services/)**
   Contains the core business logic: login sessions, hospital scoping, doctor/patient workflows, S3 file handling, and Redis-backed notifications.
4. **[`backend/src/models/`](backend/src/models/)**
   Defines all 18 MongoDB collections and their indexes (users, patients, doctors, hospitals, sessions, files, notifications, audit logs, role policies).
5. **[`backend/src/config/index.ts`](backend/src/config/index.ts)**
   Lists every environment variable, default value, and production safety check in one place. *(If you are working on the UI, also read [`frontend/lib/app/routers.dart`](frontend/lib/app/routers.dart) and [`frontend/lib/features/admin/admin_dashboard_page.dart`](frontend/lib/features/admin/admin_dashboard_page.dart).)*

---

## 4. How the Deployment Pipeline Works

- **Continuous Integration (PRs & Pushes):**
  GitHub Actions runs targeted checks based on what changed:
  - **Backend CI** checks for stray upload files, validates OpenAPI, audits dependencies, builds TypeScript, and runs Jest tests with coverage.
  - **Frontend CI** checks property catalog sync, `flutter analyze`, and `flutter test`.
  - **Docs CI** verifies that API routes, database models, OpenAPI files, diagrams, and MkDocs all match.
- **Continuous Deployment (Backend on `main`):**
  When changes under `backend/` or `deploy/` merge to `main`, GitHub Actions runs CI first and then deploys via SSH to EC2 using [`deploy/deploy.sh`](deploy/deploy.sh):
  1. Builds and starts the inactive container slot (`blue` or `green`) alongside Redis.
  2. Polls `/health/ready` until the new container reports ready.
  3. Reloads Nginx to send live traffic to the new container with zero downtime and stops the old one.
  4. Automatically rolls back to the previous slot if the post-deploy health check fails.

---

## 5. Common Mistake to Avoid

**Mistake: Running `npm run dev` (`ts-node`) when starting the backend locally.**

Many Node/TypeScript developers instinctively run `npm run dev`. In this repository, `ts-node` can fail when loading custom Express request type extensions.

**How to avoid it:** Always run the compiled build instead:

```bash
cd backend
npm run build && npm start
```

*(Bonus reminder: If you add or change any REST route or MongoDB model, update both [`docs/api/openapi.yaml`](docs/api/openapi.yaml) and [`backend/docs/api/openapi.yaml`](backend/docs/api/openapi.yaml) so they remain identical, and update [`docs/data/entities.md`](docs/data/entities.md) before pushing—Docs CI will fail if they drift out of sync.)*
