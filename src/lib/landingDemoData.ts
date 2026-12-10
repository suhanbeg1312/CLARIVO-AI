import type { ClarivoProject } from '../types/clarivo.ts';

export const LANDING_DEMO_PROJECT: ClarivoProject = {
  id: 'demo-meridian-treasury',
  createdAt: '2026-03-14T09:30:00.000Z',
  updatedAt: '2026-03-14T11:15:00.000Z',
  rawInput: `Subject: Urgent — New Client Treasury & Payouts Portal

Hi team,

Following up on our call yesterday, we want to build a modern web portal for our corporate treasury clients to manage payouts and see their cash positions in real time. Right now everything is done over spreadsheets and email approvals which is causing delays.

We need role-based logins for CFOs and finance analysts, a dashboard showing balances across accounts, and a way to submit wire or ACH payouts with a two-step approval flow. It should connect to our existing ERP (NetSuite) and bank feeds, though our IT lead hasn't sent over the API docs yet. Also needs to feel super fast, sleek, and enterprise-ready.

We're hoping to demo something to our board in about 6 weeks and launch shortly after. Compliance is obviously important since we're handling money. Let us know what you need from us to get started with a quote and timeline!

Best,
Elena Vance
VP Operations, Meridian Capital`,
  brief: {
    projectTitle: 'Meridian Corporate Treasury & Payouts Portal',
    clientName: 'Meridian Capital Group · Elena Vance',
    executiveSummary:
      'A multi-role corporate treasury web portal enabling CFOs and finance analysts to monitor cross-account cash positions and initiate wire/ACH payouts under a two-step approval workflow, replacing manual spreadsheet and email sign-offs.',
    projectObjectives: [
      'Eliminate manual spreadsheet reconciliation and email-based payout approvals.',
      'Provide unified multi-account balance visibility with dual-control authorization for wire and ACH transfers.',
      'Deliver an interactive board-ready prototype within a 6-week milestone window prior to production integration.',
    ],
    targetUsers: ['Corporate CFOs', 'Finance Analysts', 'Treasury Operations Leads'],
    inScope: [
      'Role-based access control separating Analyst initiation and CFO approval permissions',
      'Multi-account cash position dashboard with aggregated balances',
      'Wire and ACH payout submission with mandatory two-step approval queue',
      'NetSuite ERP and bank feed synchronization connector layer',
    ],
    outOfScope: [
      'Direct banking license custody or automated foreign-exchange hedging engine',
      'Native iOS and Android mobile apps for Phase 1 launch',
      'Historical multi-year ERP data migration beyond opening balances',
    ],
    readinessIndex: 62,
    readinessVerdict: 'Conditionally Ready',
    readinessRationale:
      'Core workflows and user roles are clearly stated, but bank feed API documentation, regulatory compliance scope, and real-time latency targets remain unquantified.',
    readinessBreakdown: {
      clarity: 68,
      completeness: 54,
      feasibility: 64,
      alignment: 66,
    },
    confirmedRequirements: [
      {
        id: 'demo-conf-1',
        title: 'Role-Based Access Control for CFOs & Analysts',
        description:
          'Enforce distinct authentication and authorization boundaries between finance analysts who prepare transfers and CFOs who approve disbursements.',
        category: 'Security & Auth',
        priority: 'Must-Have',
        evidenceQuote: 'We need role-based logins for CFOs and finance analysts',
        evidenceVerified: true,
        status: 'approved',
      },
      {
        id: 'demo-conf-2',
        title: 'Multi-Account Cash Position Dashboard',
        description:
          'Centralized overview aggregating available cash balances across connected corporate bank accounts.',
        category: 'Analytics & Reporting',
        priority: 'Must-Have',
        evidenceQuote: 'a dashboard showing balances across accounts',
        evidenceVerified: true,
        status: 'approved',
      },
      {
        id: 'demo-conf-3',
        title: 'Two-Step Wire & ACH Payout Approval Flow',
        description:
          'Payout initiation workflow requiring dual authorization before releasing domestic wire or ACH settlement instructions.',
        category: 'Core Payments',
        priority: 'Must-Have',
        evidenceQuote: 'submit wire or ACH payouts with a two-step approval flow',
        evidenceVerified: true,
        status: 'pending',
      },
      {
        id: 'demo-conf-4',
        title: 'NetSuite ERP & Bank Feed Integration',
        description:
          'Synchronize ledger entries and settlement records with the existing NetSuite instance and bank transaction feeds.',
        category: 'Integrations',
        priority: 'Must-Have',
        evidenceQuote: 'connect to our existing ERP (NetSuite) and bank feeds',
        evidenceVerified: true,
        status: 'pending',
      },
    ],
    ambiguousRequirements: [
      {
        id: 'demo-amb-1',
        title: 'Unquantified "Real-Time" Cash Position SLA',
        description:
          'Client expects real-time balance visibility, but bank feeds vary between instant webhooks, intraday BAI2 batches, and end-of-day reconciliation.',
        ambiguityReason:
          '"Real time" could mean sub-second webhook streaming or 15-minute polling depending on bank feed APIs.',
        suggestedInterpretation:
          'Target <= 60s refresh for webhook-enabled rails and clearly timestamp intraday batch balances.',
        evidenceQuote: 'see their cash positions in real time',
        evidenceVerified: true,
        status: 'pending',
      },
      {
        id: 'demo-amb-2',
        title: 'Undefined Performance & Board Demo Scope',
        description:
          '"Super fast, sleek" and a 6-week board demo lack concrete acceptance criteria for live data vs. sandbox environments.',
        ambiguityReason:
          'Unclear whether the 6-week board demo requires live bank settlement rails or sandbox NetSuite data.',
        suggestedInterpretation:
          'Deliver sandbox-connected interactive portal at Week 6 with production rails gated on IT API handoff.',
        evidenceQuote: 'hope to demo something to our board in about 6 weeks',
        evidenceVerified: true,
        status: 'pending',
      },
    ],
    missingRequirements: [
      {
        id: 'demo-miss-1',
        title: 'Regulatory & Audit Compliance Specification',
        description:
          'No explicit mention of SOC 2 audit logging, KYC/OFAC screening, MFA enforcement, or dual-custody signing thresholds.',
        rationale:
          'Disbursement workflows handling corporate wire transfers require immutable audit trails and strict authentication controls before launch.',
        impact: 'High',
        category: 'Compliance & Security',
        status: 'approved',
      },
      {
        id: 'demo-miss-2',
        title: 'Failed Payout Reversal & Idempotency Handling',
        description:
          'Request omits retry policies, ACH return codes, and idempotency keys to prevent duplicate wire submissions.',
        rationale:
          'Prevents accidental double-payouts during network retries or bank maintenance windows.',
        impact: 'High',
        category: 'Reliability',
        status: 'pending',
      },
      {
        id: 'demo-miss-3',
        title: 'NetSuite Schema & Bank Feed Authentication Specs',
        description:
          'API credentials, rate limits, and sandbox endpoints from Meridian IT have not been provided.',
        rationale:
          'External connector architecture cannot be estimated accurately without documented endpoint contracts.',
        impact: 'Medium',
        category: 'Integration Readiness',
        status: 'pending',
      },
    ],
    prioritisedQuestions: [
      {
        id: 'demo-q-1',
        priority: 'P0',
        targetStakeholder: 'IT Security & Infrastructure Lead',
        question:
          'Which banking partners and aggregator rails (e.g., direct SFTP/API, Plaid, Modern Treasury) provide the cash feeds, and when will sandbox credentials be available?',
        context:
          'Determines whether the 6-week board demo can connect to live sandbox feeds or requires mocked ledger connectors.',
        status: 'approved',
        answerNotes:
          'Client IT confirmed JPMorgan Treasury API sandbox access will be provisioned next Tuesday; NetSuite RESTlet docs attached.',
      },
      {
        id: 'demo-q-2',
        priority: 'P0',
        targetStakeholder: 'Compliance Officer / CFO',
        question:
          'What specific compliance standards (SOC 2 Type II, NACHA rules, hardware-key MFA for payouts above a dollar threshold) are mandatory for production release?',
        context:
          'Directly impacts authentication architecture, audit log retention, and signing policies.',
        status: 'pending',
      },
      {
        id: 'demo-q-3',
        priority: 'P1',
        targetStakeholder: 'VP Operations (Elena Vance)',
        question:
          'Should the two-step approval flow support tiered dollar thresholds where high-value wires require two separate CFO-level sign-offs?',
        context:
          'Shapes approval state machine rules and role permission matrix.',
        status: 'pending',
      },
    ],
    functionalDeliverables: [
      {
        id: 'demo-del-1',
        title: 'Architecture & Bank Connector Blueprint',
        description:
          'Finalize NetSuite sync contract, RBAC matrix, and immutable payout audit log schema.',
        acceptanceCriteria:
          'Signed off by Meridian IT and Compliance leads prior to sprint 1.',
        phase: 'Phase 1: Foundation',
        completed: true,
      },
      {
        id: 'demo-del-2',
        title: 'Treasury Dashboard & Two-Step Payout Engine',
        description:
          'Implement multi-account balance aggregation, ACH/wire initiation, and dual-approval queue.',
        acceptanceCriteria:
          'End-to-end sandbox payout verified with role enforcement and zero duplicate transfers.',
        phase: 'Phase 2: Core Build',
        completed: false,
      },
      {
        id: 'demo-del-3',
        title: 'Security Hardening & Production Cutover',
        description:
          'Complete MFA enforcement, rate-limiting, audit export, and production bank rail cutover.',
        acceptanceCriteria:
          'Penetration check and compliance checklist verified for general availability.',
        phase: 'Phase 3: Launch',
        completed: false,
      },
    ],
    riskRadar: [
      {
        axis: 'Ambiguity Exposure',
        score: 74,
        summary: 'Real-time refresh SLA and "enterprise-ready" performance targets lack concrete thresholds.',
      },
      {
        axis: 'Scope Creep',
        score: 68,
        summary: 'Unbounded board demo expectations may collide with full production readiness.',
      },
      {
        axis: 'Technical Complexity',
        score: 62,
        summary: 'Idempotent ACH/wire settlement states and dual-approval concurrency require careful design.',
      },
      {
        axis: 'Timeline Pressure',
        score: 82,
        summary: '6-week board demo target leaves minimal buffer while external API docs remain pending.',
      },
      {
        axis: 'Integration Risk',
        score: 78,
        summary: 'NetSuite and bank feed API documentation has not yet been delivered by client IT.',
      },
      {
        axis: 'Security & Compliance',
        score: 71,
        summary: 'Financial disbursement workflow needs explicit SOC 2, MFA, and audit retention alignment.',
      },
    ],
    scopeRisks: [
      {
        id: 'demo-risk-1',
        title: 'Missing Bank Feed & NetSuite API Documentation',
        dimension: 'Integration Risk',
        severity: 'High',
        likelihood: 'High',
        mitigation:
          'Build an adapter interface for Week 6 board demo using documented stubs while scheduling a technical handoff with Meridian IT within 5 business days.',
        evidenceQuote: "our IT lead hasn't sent over the API docs yet",
        evidenceVerified: true,
        status: 'approved',
      },
      {
        id: 'demo-risk-2',
        title: 'Compressed 6-Week Board Demo Window',
        dimension: 'Timeline Pressure',
        severity: 'High',
        likelihood: 'Medium',
        mitigation:
          'Separate the 6-week sandboxed executive demo milestone from post-demo production banking rail certification.',
        evidenceQuote: 'hoping to demo something to our board in about 6 weeks',
        evidenceVerified: true,
        status: 'pending',
      },
      {
        id: 'demo-risk-3',
        title: 'Unspecified Financial Compliance Controls',
        dimension: 'Security & Compliance',
        severity: 'Medium',
        likelihood: 'Medium',
        mitigation:
          'Lock MFA, hardware-token approval thresholds, and immutable audit logging requirements before finalizing fixed-bid pricing.',
        evidenceQuote: "Compliance is obviously important since we're handling money",
        evidenceVerified: true,
        status: 'pending',
      },
    ],
  },
};
