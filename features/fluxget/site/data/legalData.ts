import type { LegalBlock } from '../../shared/types/site.ts';

export const PRIVACY_TITLE = 'Privacy Policy';

export const PRIVACY_BLOCKS: readonly LegalBlock[] = [
  { type: 'paragraph', boldPrefix: 'Last updated:', text: '[date]' },
  {
    type: 'paragraph',
    text: 'This policy explains how [company legal name] (“FLUXGET”, “we”) handles personal data when you use our website and service.',
  },
  { type: 'heading', text: '1. What we collect' },
  {
    type: 'list',
    items: [
      'Account details: name, email address and login details.',
      'Album details: album names, Google Drive links and the QR codes you create.',
      'Payment details: plan, amount and payment status. [Payment provider] handles card, bank or UPI details.',
      'Technical data: IP address, browser, device type and usage logs.',
      'Messages you send to our support team.',
    ],
  },
  { type: 'heading', text: '2. Your photos and videos' },
  {
    type: 'paragraph',
    text: 'Your media stays in your own Google Drive. We store the link you give us so that the QR code can open it. Anyone who has the link or QR code may be able to view the folder, depending on your Drive settings. Google’s own privacy policy applies to files stored in Drive.',
  },
  { type: 'heading', text: '3. Why we use data' },
  {
    type: 'list',
    items: [
      'To create and manage your account, albums and QR codes.',
      'To take payments and keep records.',
      'To give support and send service messages.',
      'To keep the service secure and prevent misuse.',
      'To meet legal duties.',
    ],
  },
  {
    type: 'paragraph',
    text: 'Where the law needs your consent, we ask for it. You can withdraw it at any time.',
  },
  { type: 'heading', text: '4. Who we share it with' },
  {
    type: 'paragraph',
    text: 'We share data only with providers who help us run the service (such as [hosting provider] and [payment provider]), or when the law requires it. We do not sell your personal data. Some providers may process data outside India.',
  },
  { type: 'heading', text: '5. How long we keep it' },
  {
    type: 'paragraph',
    text: 'We keep account and album data while your account is active, and for [number] days after you delete it. We may keep payment records longer where the law requires.',
  },
  { type: 'heading', text: '6. Your rights' },
  {
    type: 'paragraph',
    text: 'You can ask to see, correct, update or delete your personal data, withdraw consent, or nominate another person to act for you. We will reply within [number] days, and no later than the law allows. You may also complain to the Data Protection Board of India, as the law provides.',
  },
  { type: 'heading', text: '7. People in your photos' },
  {
    type: 'paragraph',
    text: 'You are responsible for having permission to share photos and videos of other people. If you appear in an album and want it removed, contact the album owner or write to us.',
  },
  { type: 'heading', text: '8. Children' },
  {
    type: 'paragraph',
    text: 'You must be 18 or older to create an account. Where we process a child’s personal data, we need verifiable consent from a parent or guardian where the law requires it.',
  },
  { type: 'heading', text: '9. Security' },
  {
    type: 'paragraph',
    text: 'We use reasonable safeguards to protect data. No system is completely secure. If a data breach affects you, we will inform you as the law requires.',
  },
  { type: 'heading', text: '10. Cookies and similar tools' },
  {
    type: 'paragraph',
    text: '[List the cookies, analytics tools and browser storage you use, or state that you use none.]',
  },
  { type: 'heading', text: '11. Changes and contact' },
  {
    type: 'paragraph',
    text: 'We will post changes on this page and update the date above. For questions or complaints, contact [grievance officer name] at [email address], [postal address].',
  },
];

export const TERMS_TITLE = 'Terms and Conditions';

export const TERMS_BLOCKS: readonly LegalBlock[] = [
  { type: 'paragraph', boldPrefix: 'Last updated:', text: '[date]' },
  {
    type: 'paragraph',
    text: 'These terms apply when you use FLUXGET, a service run by [company legal name]. By using it, you agree to them.',
  },
  { type: 'heading', text: '1. The service' },
  {
    type: 'paragraph',
    text: 'FLUXGET creates and manages QR codes and share links for photos and videos kept in your Google Drive. FLUXGET is not a backup service. Keep your own copies.',
  },
  { type: 'heading', text: '2. Your account' },
  {
    type: 'paragraph',
    text: 'You must be 18 or older, give correct details, keep your login safe and tell us if someone else uses your account.',
  },
  { type: 'heading', text: '3. Your content' },
  {
    type: 'paragraph',
    text: 'You own your photos and videos. You confirm that you have the right to share them and the permission of the people in them. You control the sharing settings of your Drive folders.',
  },
  { type: 'heading', text: '4. What is not allowed' },
  {
    type: 'list',
    items: [
      'Illegal, harmful or abusive content, including any sexual content involving children.',
      'Content that breaks someone’s privacy, copyright or other rights.',
      'Malware, spam or misleading links.',
      'Trying to break, copy or overload the service.',
    ],
  },
  { type: 'heading', text: '5. Plans and payments' },
  {
    type: 'paragraph',
    text: 'Plan prices, album limits and QR validity are shown on the Pricing page. Prices are in [currency] and [include or exclude] taxes. Monthly and yearly plans [renew automatically / do not renew automatically]. A day pass QR stops working after its validity period.',
  },
  { type: 'heading', text: '6. Cancellation and refunds' },
  {
    type: 'paragraph',
    text: '[State how to cancel, when refunds are given, and how long they take.]',
  },
  { type: 'heading', text: '7. Other services' },
  {
    type: 'paragraph',
    text: 'The service depends on Google Drive and other providers. We do not control them. Their terms also apply to your use of them.',
  },
  { type: 'heading', text: '8. Suspension and ending' },
  {
    type: 'paragraph',
    text: 'We may suspend or close an account that breaks these terms or puts others at risk. You may stop using the service and ask us to delete your account at any time.',
  },
  { type: 'heading', text: '9. Availability and liability' },
  {
    type: 'paragraph',
    text: 'We try to keep the service working but do not promise it will always be available or free of errors. As far as the law allows, we are not responsible for indirect losses, and our total liability is limited to the amount you paid us in the last [number] months. Nothing here removes rights that the law gives you.',
  },
  { type: 'heading', text: '10. Law and disputes' },
  {
    type: 'paragraph',
    text: 'These terms follow the laws of India. Courts in [city] have jurisdiction.',
  },
  { type: 'heading', text: '11. Changes and contact' },
  {
    type: 'paragraph',
    text: 'We may update these terms and will post the new date here. Contact us at [email address], [postal address].',
  },
];
