# CLARIVO

> **Turn Ambiguity Into Clarity**

CLARIVO is an AI-powered requirements intelligence platform designed to transform unstructured client communications—such as sales emails, discovery notes, messy transcripts, and Request for Proposals (RFPs)—into structured, verifiable, enterprise-grade software requirement briefs.

Submitted for **Round 3 of the TryHackingMe Hackathon**.

---

## 1. Project Overview

Software development projects frequently stall or fail due to ambiguous requirements, unverified assumptions, conflicting stakeholder demands, and poor traceability. CLARIVO solves this by ingesting raw client text and running a multi-stage AI analysis pipeline powered by Google Gemini. 

CLARIVO extracts, classifies, validates, and grounds every requirement against original source documents, producing a fully interactive Executive Brief Workspace equipped with risk telemetry, conflict detection, traceability maps, automated test cases, and client export capabilities.

---

## 2. Key Features

- **Evidence-Backed Requirement Extraction**: Every confirmed requirement is linked to exact verbatim quotes from source documents with automatic confidence grading and verification badges (`verified_verbatim`, `paraphrase_matched`, `unverified_needs_review`).
- **Structured Requirement Classification**: Automatically categorizes items into Functional, Non-Functional (with NFR sub-categories like Security, Performance, Scalability, Availability), and Constraints.
- **Acceptance Criteria Generation**: Generates clear, testable acceptance criteria for all extracted requirements.
- **Conflict & Contradiction Detection**: Identifies competing stakeholder statements, preserves dual quotations (`quoteA` and `quoteB`), evaluates coexistence possibilities, and generates clarification questions.
- **AI-Powered Risk Detection & Insights**: Evaluates 6 core risk dimensions (Ambiguity Exposure, Scope Creep, Technical Complexity, Timeline Pressure, Integration Risk, Security & Compliance) and extracts granular scope risks with severity ratings and mitigation recommendations.
- **Readiness Scoring & 3D Risk Visualization**: Computes a dynamic Project Readiness Index and renders interactive 3D WebGL visualizations for the Readiness Orb and Scope Risk Radar.
- **Dependencies & Traceability**: Maps logical dependency relationships (`requires`, `blocks`, `conflicts_with`, `relates_to`) across project components.
- **Automated Test Case Generation**: Generates structured QA test cases linked directly to functional requirements.
- **Client Clarification Tracking**: Prioritizes and organizes stakeholder questions (`P0`, `P1`, `P2`) to resolve ambiguities early.
- **Deliverables Tracking**: Organizes project scope into structured delivery phases (Foundation, Core Build, Launch).
- **Professional Exports**: Instant export of executive briefs as clean Markdown or formatted PDF reports.
- **Saved Briefs & Project Management**: Cloud persistence via Firebase Firestore paired with a reliable local storage session fallback.

---

## 3. Technology Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS, Lucide React icons, Motion (Framer Motion), Three.js (3D WebGL spatial widgets).
- **Backend**: Node.js, Express, TypeScript, `tsx`.
- **AI Integration**: `@google/genai` SDK utilizing Google Gemini models.
- **Database & Authentication**: Firebase Firestore and Firebase Authentication (Google Sign-In).
- **Deployment**: Vercel / serverless Node.js runtime.
- **Testing**: Node.js built-in test runner (`node:test` with `node:assert/strict`).

---

## 4. System Architecture

CLARIVO employs a client-server architecture where the React Single Page Application (SPA) communicates with an Express backend proxy. The backend orchestrates secure calls to the Google Gemini API, enforces strict Zod validation and evidence grounding safeguards, and persists project states to Firebase Firestore or local storage.

```mermaid
graph TD
    Client[React SPA Frontend] -->|REST API / JSON| Express[Express Server Backend]
    Express -->|Server-side Proxy| Gemini[Google Gemini API]
    Express -->|Validate & Ground| Evidence[Evidence Verification Engine]
    Evidence -->|Persist Brief DTO| Firestore[(Firebase Firestore)]
    Client -.->|Fallback State| LocalStorage[(Browser LocalStorage)]
    Client -->|Google Sign-In| FirebaseAuth[Firebase Authentication]
```

---

## 5. Prerequisites

Before setting up CLARIVO locally, ensure you have:
- **Node.js**: Version 18.x or 20.x+ recommended.
- **npm**: Version 9.x+ (comes with Node.js).
- **Google Gemini API Key**: Required for AI analysis (`GEMINI_API_KEY`).
- **Firebase Project** (Optional for local-only mock mode; required for cloud sign-in and Firestore persistence).

---

## 6. Installation and Local Setup

1. **Clone the repository**:
   ```bash
   git clone https://github.com/your-username/clarivo.git
   cd clarivo
   ```

2. **Install dependencies**:
   ```bash
   npm install
   ```

3. **Configure environment variables**:
   Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
   Open `.env` and add your Google Gemini API key:
   ```env
   GEMINI_API_KEY="your_actual_gemini_api_key_here"
   ```

4. **Start the development server**:
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## 7. Environment Configuration

CLARIVO reads server-side secrets from environment variables and safe public client configuration from `firebase-applet-config.json` and client-side `VITE_` variables.

### Environment Variables (`.env`)
```env
# Required: Server-side secret for Google Gemini API calls
GEMINI_API_KEY="MY_GEMINI_API_KEY"

# Runtime App URL
APP_URL="http://localhost:3000"

# Optional Client Firebase Config Overrides (safe public browser identifiers):
# VITE_FIREBASE_API_KEY=""
# VITE_FIREBASE_AUTH_DOMAIN=""
# VITE_FIREBASE_PROJECT_ID=""
# VITE_FIREBASE_STORAGE_BUCKET=""
# VITE_FIREBASE_MESSAGING_SENDER_ID=""
# VITE_FIREBASE_APP_ID=""
# VITE_FIREBASE_DATABASE_ID=""

# Optional Firestore write gate for Phase 2 assumptions & constraints
VITE_ENABLE_FIRESTORE_ASSUMPTIONS_CONSTRAINTS="false"

# Optional server API auth enforcement ("true" to require verified Firebase ID tokens on private /api/* routes)
REQUIRE_FIREBASE_AUTH="false"
```

### Firebase Client Config (`firebase-applet-config.json`)
The application bundles a default client configuration in `firebase-applet-config.json`. If you wish to connect CLARIVO to your own Firebase project, update `firebase-applet-config.json` or supply `VITE_FIREBASE_*` environment variables in your `.env` file.

---

## 8. Firebase Configuration

To enable cloud authentication and Firestore data synchronization:

1. **Create a Firebase Project**: Go to the [Firebase Console](https://console.firebase.google.com/).
2. **Enable Authentication**:
   - Enable **Google** as a sign-in provider in the Authentication tab.
   - Add your local or deployment domain to authorized domains.
3. **Provision Firestore**: Create a Firestore database in Native mode.
4. **Deploy Security Rules**:
   The repository includes security rules in `firestore.rules`. To deploy them using the Firebase CLI:
   ```bash
   npm install -g firebase-tools
   firebase login
   firebase init firestore
   firebase deploy --only firestore:rules
   ```

---

## 9. Running and Building

- **Start Development Server**:
  ```bash
  npm run dev
  ```
- **Run Automated Test Suites**:
  ```bash
  npm test
  ```
- **Type-Check Codebase (`tsc`)**:
  ```bash
  npm run lint
  ```
- **Create Production Build**:
  ```bash
  npm run build
  ```
- **Start Production Server**:
  ```bash
  npm start
  ```

---

## 10. Deployment

CLARIVO is structured for serverless deployment on platforms like Vercel or Google Cloud Run.

- **Vercel**: The project includes a `vercel.json` configuration file. When deploying on Vercel:
  1. Link your GitHub repository to Vercel.
  2. Set the `GEMINI_API_KEY` environment variable in Vercel Project Settings > Environment Variables.
  3. Ensure build command is `npm run build` and output directory is `dist`.

---

## 11. Repository Structure

```text
├── api/                    # Serverless entrypoints
├── server/                 # Express backend orchestration & analysis pipeline
├── src/                    # React frontend application
│   ├── components/         # Workspace, intake, risk radar & UI components
│   ├── lib/                # Evidence verification, validation & export utilities
│   ├── types/              # TypeScript type definitions
│   ├── App.tsx             # Root application component
│   └── main.tsx            # Client entry point
├── tests/                  # Automated node:test test suites
├── server.ts               # Express server entry point with Vite middleware
├── firestore.rules         # Firestore security & access rules
├── firebase-applet-config.json # Default Firebase client config
└── package.json            # Project dependencies and npm scripts
```

---

## 12. Troubleshooting

- **Missing Gemini API Key**: If AI analysis fails immediately, verify that `GEMINI_API_KEY` is correctly set in your `.env` file and that the server was restarted.
- **Gemini Rate Limits / 503 Errors**: CLARIVO includes bounded exponential backoff and transient error retries. If high demand persists, wait a few seconds and retry.
- **Firebase Authentication Errors**: Ensure Google Sign-In is enabled in your Firebase Console and your current domain is added to authorized domains.
- **Firestore Permission Errors**: Verify that your Firestore security rules (`firestore.rules`) are deployed and that user ownership rules match your authenticated UID.
- **Local Storage Fallback**: If Firebase is not configured, CLARIVO automatically falls back to browser `localStorage` so you can test and inspect briefs offline.

---

## 13. Security Considerations

- **Server-Side API Key Protection**: The Gemini API key is kept strictly server-side (`process.env.GEMINI_API_KEY`) and never exposed to the browser.
- **Token Verification**: Backend API routes support optional strict JWT validation (`verifyFirebaseJwtWithCerts`) when `REQUIRE_FIREBASE_AUTH=true`.
- **Firestore Rules**: Security rules enforce default-deny behavior, authenticated user ownership, and strict item count limits.

---

## 14. Known Limitations

- **Assumptions & Constraints Feature Gate**: Assumptions and Constraints persistence currently defaults to browser-local storage because their Firestore synchronization feature gate (`VITE_ENABLE_FIRESTORE_ASSUMPTIONS_CONSTRAINTS`) is disabled by default in production stability builds.
- **Document Ingestion Limits**: Extremely large PDF or Word documents should be summarized or split if they exceed serverless execution payload limits.

---

## 15. Future Roadmap

- **Jira, Linear, & GitHub Issues Integration**: One-click export of confirmed requirements and deliverables directly into issue trackers.
- **Voice Meeting Intake**: Direct audio upload of stakeholder discovery meetings with automated Gemini speech transcription into structured requirements briefs.
- **Multi-Stakeholder Collaboration**: Real-time collaborative commentary and sign-off workflows for distributed product teams.

---

*Developed by Team Shift • Turn Ambiguity Into Clarity*
