export interface SampleRequestTemplate {
  id: string;
  label: string;
  projectTitleHint: string;
  clientNameHint: string;
  rawInput: string;
}

export const SAMPLE_REQUESTS: SampleRequestTemplate[] = [
  {
    id: 'fintech-portal',
    label: 'B2B Treasury & Payouts Email',
    projectTitleHint: 'Meridian Treasury Portal',
    clientNameHint: 'Meridian Capital Group',
    rawInput: `Subject: Urgent — New Client Treasury & Payouts Portal

Hi team,

Following up on our call yesterday, we want to build a modern web portal for our corporate treasury clients to manage payouts and see their cash positions in real time. Right now everything is done over spreadsheets and email approvals which is causing delays.

We need role-based logins for CFOs and finance analysts, a dashboard showing balances across accounts, and a way to submit wire or ACH payouts with a two-step approval flow. It should connect to our existing ERP (NetSuite) and bank feeds, though our IT lead hasn't sent over the API docs yet. Also needs to feel super fast, sleek, and enterprise-ready.

We're hoping to demo something to our board in about 6 weeks and launch shortly after. Compliance is obviously important since we're handling money. Let us know what you need from us to get started with a quote and timeline!

Best,
Elena Vance
VP Operations, Meridian Capital`,
  },
  {
    id: 'retail-replatform',
    label: 'Omnichannel D2C Replatform',
    projectTitleHint: 'Atelier Nord Commerce Rebuild',
    clientNameHint: 'Atelier Nord',
    rawInput: `Hey! We're looking to replace our clunky legacy storefront before Q4 holiday traffic hits. We sell custom-fitted architectural lighting across North America and Europe.

Customers should be able to configure fixture finishes, cord lengths, and dimming options right on the product page and see pricing update live. We also work with interior designers who need trade pricing tiers, saved project moodboards, and tax-exempt checkout. Inventory needs to sync with our warehouse system so we don't oversell limited brass runs.

Mobile experience has to be seamless because 70% of our traffic is on phones. Oh, and we want AI search or recommendations so shoppers find matching sconces easily. Target go-live is October 15th if possible. Budget is flexible depending on scope, just want to avoid surprises.`,
  },
  {
    id: 'clinic-ops',
    label: 'Multi-Clinic Patient Intake App',
    projectTitleHint: 'Vela Care Intake & Triage',
    clientNameHint: 'Vela Health Partners',
    rawInput: `Hi there,

We operate 12 outpatient physical therapy clinics and want a custom patient intake and scheduling companion app. Patients currently fill out clipboards in the waiting room and our front desk manually types everything into our EHR.

We want patients to complete digital intake forms on their phone before arriving, upload insurance cards, sign consent forms, and reschedule appointments without calling the front desk. Front desk staff need a queue screen to check people in and flag missing paperwork. Needs to be secure for patient health data and easy for older patients to use. No idea yet which EHR API endpoints are open to third parties—we'll loop in our vendor next month.`,
  },
];
