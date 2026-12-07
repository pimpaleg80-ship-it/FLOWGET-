import type { LegalBlock } from '../../shared/types/site.ts';

export const PRIVACY_TITLE = 'Privacy Policy';

export const PRIVACY_BLOCKS: readonly LegalBlock[] = [
  { type: 'paragraph', boldPrefix: 'Effective Date:', text: '7 December 2026' },
  { type: 'paragraph', boldPrefix: 'Last Updated:', text: '7 December 2026' },
  {
    type: 'paragraph',
    text: 'This Privacy Policy explains how FLUXORA (“FLUXGET”, “we”, “us”, “our”) collects, uses, stores, and protects personal data when you visit https://flowget.vercel.app/ or use the FLUXGET web application and gallery delivery service.',
  },
  { type: 'heading', text: '1. Information We Collect' },
  {
    type: 'list',
    items: [
      'Account and profile information: your name, studio or display name, email address, and login credentials.',
      'Gallery and album information: album titles, event dates, location labels, descriptions, Guest Experience design choices, Google Drive folder connections, and permanent QR share links.',
      'Uploaded media metadata: filenames, dimensions, file sizes, previews, and media types stored for gallery display.',
      'WhatsApp and support communications: messages, enquiries, plan requirements, and email or WhatsApp conversations you choose to send to our team.',
      'Plan and payment confirmation records: selected or custom plan details, confirmed amount, payment confirmation references you share with us, activation dates, and invoice records.',
      'Technical and security data: IP address, browser/device information, and basic access logs used to keep accounts, albums, and guest galleries secure.',
    ],
  },
  { type: 'heading', text: '2. WhatsApp & Direct Support Communication' },
  {
    type: 'paragraph',
    text: 'Customers commonly contact the FLUXGET team through our official WhatsApp number (+91 9322616210) or email (hqfluxora@gmail.com) to ask product questions, discuss features, request customized plans, receive direct payment instructions, or get support.',
  },
  {
    type: 'paragraph',
    text: 'We only receive and access information that you voluntarily share in those conversations. Messages sent over WhatsApp are also subject to WhatsApp / Meta’s own privacy policies and terms.',
  },
  { type: 'heading', text: '3. Payment Information' },
  {
    type: 'paragraph',
    text: 'FLUXGET does not process payments automatically through an online card or payment gateway on the website. Pricing and payment instructions are shared directly by the FLUXGET team during your enquiry, and plan activation is performed manually after your payment is confirmed.',
  },
  {
    type: 'list',
    items: [
      'We may keep payment confirmation details (such as the reference you share, amount, date, and plan granted) for verification, invoicing, and accounting records.',
      'FLUXGET never asks for and does not collect your UPI PIN, OTP, net-banking password, or full card credentials.',
    ],
  },
  { type: 'heading', text: '4. Your Photos, Videos & Google Drive' },
  {
    type: 'paragraph',
    text: 'Your original photos and videos remain stored in your own connected Google Drive account. Google’s own privacy policy applies to files stored inside Google Drive. When an album is published, anyone with its QR link (and PIN or OTP if enabled) can view or download permitted gallery items.',
  },
  {
    type: 'paragraph',
    text: 'You are responsible for ensuring you have permission from people appearing in your photos and videos before sharing an album. Anyone appearing in a gallery may contact the album owner or write to hqfluxora@gmail.com for assistance.',
  },
  { type: 'heading', text: '5. How We Use & Share Data' },
  {
    type: 'list',
    items: [
      'To create and manage your account, Studio workspace, albums, QR codes, and Guest Experience settings.',
      'To discuss plan requirements, confirm payments, manually activate your plan, and issue invoices.',
      'To provide customer support over WhatsApp and email.',
      'To protect the platform against unauthorized access, abuse, and security incidents.',
      'We do not sell your personal data. We share data only with essential infrastructure providers (such as cloud hosting, database/authentication, and Google Drive when connected by you) or when required by applicable law.',
    ],
  },
  { type: 'heading', text: '6. Data Protection & Retention' },
  {
    type: 'list',
    items: [
      'Account and album records are kept while your account remains active or until you request deletion.',
      'Published albums stay accessible to guests for the retention window of your confirmed plan (up to 14 days on Free Trial, 7 days on Mini, 15 days on Standard, 30 days on Premium, or as agreed for a custom arrangement). Album expiry never deletes your original Google Drive files.',
      'Invoices, payment confirmation records, and support records may be retained as required for accounting, tax, or legal obligations.',
      'We apply reasonable technical and organizational safeguards (including encrypted connections and access controls), though no online system can guarantee absolute security.',
    ],
  },
  { type: 'heading', text: '7. Your Rights' },
  {
    type: 'paragraph',
    text: 'Subject to applicable Indian law (including the Digital Personal Data Protection Act, 2023, where applicable), you may request access to, correction of, or deletion of your personal data, or withdraw consent for optional processing. Contact hqfluxora@gmail.com from your registered email address so we can verify and process your request.',
  },
  { type: 'heading', text: '8. Cookies & Browser Storage' },
  {
    type: 'paragraph',
    text: 'FLUXGET uses essential session cookies and browser storage needed for authentication, security, and Studio workspace preferences. We do not use third-party advertising trackers.',
  },
  { type: 'heading', text: '9. Children & Contact' },
  {
    type: 'paragraph',
    text: 'FLUXGET is intended for users aged 18 and older. For privacy questions, data requests, or complaints, contact FLUXGET by FLUXORA at hqfluxora@gmail.com or via official WhatsApp (+91 9322616210). We will post policy updates on this page with a revised Effective / Last Updated date.',
  },
];

export const TERMS_TITLE = 'Terms and Conditions';

export const TERMS_BLOCKS: readonly LegalBlock[] = [
  { type: 'paragraph', boldPrefix: 'Effective Date:', text: '7 December 2026' },
  { type: 'paragraph', boldPrefix: 'Last Updated:', text: '7 December 2026' },
  {
    type: 'paragraph',
    text: 'These Terms and Conditions govern your access to and use of FLUXGET (offered by FLUXORA) at https://flowget.vercel.app/. By creating an account or using FLUXGET, you agree to these terms.',
  },
  { type: 'heading', text: '1. The Service' },
  {
    type: 'paragraph',
    text: 'FLUXGET provides QR-based event photo and video delivery connected to your Google Drive, along with customizable guest gallery experiences. FLUXGET is a delivery platform, not a long-term archival backup service; you should always retain copies of your original files.',
  },
  { type: 'heading', text: '2. Eligibility & Account Security' },
  {
    type: 'paragraph',
    text: 'You must be at least 18 years old and provide accurate account details. You are responsible for safeguarding your login credentials and notifying us promptly at hqfluxora@gmail.com if you suspect unauthorized account access.',
  },
  { type: 'heading', text: '3. Plans & Pricing' },
  {
    type: 'list',
    items: [
      'Website plans (Free Trial, Mini, Standard, and Premium) describe our standard offerings, pricing in INR, and gallery access durations.',
      'You may contact the FLUXGET team via WhatsApp or email to discuss your specific event or studio needs; customized plan arrangements may be offered.',
      'Only the specific plan, pricing, duration, and feature arrangement confirmed directly between you and the FLUXGET team apply to your account.',
    ],
  },
  { type: 'heading', text: '4. Ordering & Direct Payment' },
  {
    type: 'list',
    items: [
      'Paid plans are not billed or collected automatically through an online website checkout.',
      'To purchase or renew a plan, contact the FLUXGET team via the official WhatsApp contact button (+91 9322616210) or hqfluxora@gmail.com.',
      'Our team will confirm your plan and share payment instructions directly. Always verify the payment details with our official contact before transferring funds.',
      'Retain your payment confirmation reference until your plan is activated. Never share your UPI PIN, OTP, or banking password with anyone.',
    ],
  },
  { type: 'heading', text: '5. Manual Plan Activation & Plan Changes' },
  {
    type: 'list',
    items: [
      'Plan activation is performed manually by the FLUXGET team after confirming your agreed payment.',
      'Access, album retention windows, and Guest Experience features depend on the plan confirmed for your account. Activation timing depends on team review and confirmation.',
      'Plans do not auto-renew or auto-debit. To upgrade, downgrade, renew, or request custom limits, contact our team; changes take effect only upon mutual confirmation.',
    ],
  },
  { type: 'heading', text: '6. Cancellation & Refunds' },
  {
    type: 'paragraph',
    text: 'You may stop using FLUXGET or request account/subscription cancellation at any time by contacting hqfluxora@gmail.com or +91 9322616210. Because paid plans are confirmed and activated manually on an individual basis, refund requests (including duplicate payments, incorrect amounts, or payments where activation has not occurred) are reviewed case-by-case with your payment confirmation details. Applicable statutory consumer rights under Indian law remain unaffected.',
  },
  { type: 'heading', text: '7. Your Content & Acceptable Use' },
  {
    type: 'list',
    items: [
      'You retain ownership of your photos and videos and must have the necessary rights and permissions from individuals depicted.',
      'You must not upload or share unlawful, infringing, abusive, or harmful content (including any content involving minors), malware, spam, or attempt to bypass security or rate limits.',
      'We may suspend or terminate accounts that violate these terms or pose security risks.',
    ],
  },
  { type: 'heading', text: '8. Third-Party Services & Availability' },
  {
    type: 'paragraph',
    text: 'FLUXGET relies on third-party services including Google Drive and WhatsApp (Meta), whose own terms apply. While we strive for reliable uptime, temporary interruptions may occur due to maintenance, technical issues, banking/payment network delays, or third-party outages.',
  },
  { type: 'heading', text: '9. Liability, Law & Contact' },
  {
    type: 'paragraph',
    text: 'To the maximum extent permitted by applicable Indian law (including the Information Technology Act, 2000 and Consumer Protection Act, 2019, without waiving non-excludable statutory rights), FLUXGET is provided on an “as available” basis and we are not liable for indirect or consequential losses. These terms are governed by the laws of India. For questions, disputes, or support, contact hqfluxora@gmail.com or WhatsApp +91 9322616210.',
  },
];
