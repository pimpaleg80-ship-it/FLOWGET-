import type {
  CubeStorySlide,
  FaqItem,
  PricingPeriod,
  PricingTierGroup,
  QrPlaceItem,
  SimpleCardItem,
  SiteFeature,
  StepItem,
  VersusColumn,
} from '../../shared/types/site.ts';

export const CUBE_SLIDES: readonly CubeStorySlide[] = [
  {
    title: 'Upload once.',
    lead: 'Drop your photos and videos into Google Drive. Original quality, your storage.',
  },
  {
    title: 'Generate a QR.',
    lead: 'Paste the link and FLUXGET creates a printable QR for the album in a click.',
  },
  {
    title: 'Scan and get.',
    lead: 'Guests scan with any phone camera and land straight on their photos and videos.',
  },
];

export const WORD_FILL_TEXT =
  'Every wedding, every trip, every shoot ends the same way: someone asks for the photos. FLUXGET turns that moment into one scan, so memories reach everyone instantly, in full quality, without a single app install.';

export const HORIZONTAL_STEPS: readonly StepItem[] = [
  {
    num: '01',
    eyebrow: 'Step one',
    title: 'Log in',
    description: 'Create your FLUXGET account and open your dashboard in seconds.',
    image: '/images/steps/step-01-log-in.png',
    overlay:
      'radial-gradient(circle at 88% 18%, rgba(255, 240, 246, 0.42), transparent 42%), linear-gradient(to top right, rgba(255, 240, 246, 0.92), rgba(255, 240, 246, 0.45), rgba(255, 240, 246, 0.2))',
  },
  {
    num: '02',
    eyebrow: 'Step two',
    title: 'Upload to Drive',
    description: 'Drop photos and videos in a Drive folder. Original quality, your storage.',
    image: '/images/steps/step-02-upload-to-drive.png',
    overlay:
      'radial-gradient(circle at 88% 18%, rgba(255, 212, 25, 0.42), transparent 42%), linear-gradient(to top right, rgba(255, 212, 25, 0.92), rgba(255, 212, 25, 0.45), rgba(255, 212, 25, 0.2))',
  },
  {
    num: '03',
    eyebrow: 'Step three',
    title: 'Generate QR',
    description: 'Paste the link, name the album and get a printable QR instantly.',
    image: '/images/steps/step-03-generate-qr.png',
    overlay:
      'radial-gradient(circle at 88% 18%, rgba(255, 89, 155, 0.42), transparent 42%), linear-gradient(to top right, rgba(255, 89, 155, 0.92), rgba(255, 89, 155, 0.45), rgba(255, 89, 155, 0.2))',
  },
  {
    num: '04',
    eyebrow: 'Step four',
    title: 'Print or share',
    description: 'Put it on banners, invitations, tables or send it in any chat.',
    image: '/images/steps/step-04-print-or-share.png',
    overlay:
      'radial-gradient(circle at 88% 18%, rgba(255, 212, 25, 0.48), transparent 44%), linear-gradient(to top right, rgba(255, 212, 25, 0.92), rgba(255, 212, 25, 0.45), rgba(255, 212, 25, 0.2))',
  },
  {
    num: '05',
    eyebrow: 'Step five',
    title: 'Scan & get',
    description: 'Guests scan with a phone camera and land straight on their media.',
    image: '/images/steps/step-05-scan-and-get.png',
    overlay:
      'radial-gradient(circle at 88% 18%, rgba(117, 7, 42, 0.45), transparent 44%), linear-gradient(to top right, rgba(117, 7, 42, 0.92), rgba(117, 7, 42, 0.55), rgba(117, 7, 42, 0.25))',
  },
];

export const HOME_WHY_CARDS: readonly SiteFeature[] = [
  {
    num: '01',
    title: 'QR-first delivery',
    description: 'Every album gets its own QR code. Print it, show it on screen, or send it on chat.',
  },
  {
    num: '02',
    title: 'Your Drive, your files',
    description: 'Original quality stays in your Google Drive. We never re-compress or hold your media.',
  },
  {
    num: '03',
    title: 'Admin control',
    description: 'Manage users, suspend access and track every share from a clean admin panel.',
  },
];

export const QR_PLACES: readonly QrPlaceItem[] = [
  {
    variantClass: 'fg-p-inv',
    title: 'On the invitation',
    description: 'Add the QR to the card before you send it. Guests already know where the photos will be.',
    mockHeading: 'You are invited',
    mockCaption: 'Photos from our day',
  },
  {
    variantClass: 'fg-p-tab',
    title: 'On every table',
    description: 'A small table card lets people scan while they sit, without asking anyone.',
    mockHeading: 'Table 07',
    mockCaption: 'Scan for photos',
  },
  {
    variantClass: 'fg-p-ban',
    title: 'On the banner',
    description: 'Put a large QR near the entrance or stage so a whole crowd can find it.',
    mockHeading: 'College fest',
    mockCaption: 'Scan. Get. Done.',
  },
  {
    variantClass: 'fg-p-chat',
    title: 'In any chat',
    description: 'Send the QR or the link to family and friends who could not come.',
    mockHeading: 'Family group',
    mockCaption: 'Here are the photos',
  },
];

export const USE_CASES: readonly SimpleCardItem[] = [
  {
    title: 'Weddings',
    description: 'Share the haldi, ceremony and reception as separate albums, each with its own QR.',
  },
  {
    title: 'College fests',
    description: 'Give each day or competition an album and show the code on the stage screen.',
  },
  {
    title: 'Trips',
    description: 'Collect the trip photos in one Drive folder and send one code to the group.',
  },
  {
    title: 'Photo shoots',
    description: 'Hand your client a QR card with the finished photos in original quality.',
  },
  {
    title: 'Organisers',
    description: 'Keep every event album and QR together in one dashboard.',
  },
  {
    title: 'Small businesses',
    description: 'Share launch, opening day or product videos without sending large files.',
  },
];

export const EVENT_TIMELINE: readonly SimpleCardItem[] = [
  {
    title: 'Before the event',
    description: 'Log in, create a Drive folder for the album and set it to “Anyone with the link”. Paste the link into FLUXGET.',
  },
  {
    title: 'Print your code',
    description: 'Name the album, then print the QR on cards, banners or invitations.',
  },
  {
    title: 'During the event',
    description: 'Guests scan with their phone camera. They do not need an app or an account.',
  },
  {
    title: 'As photos arrive',
    description: 'Add new photos and videos to the same Drive folder. The same link opens them.',
  },
  {
    title: 'Afterwards',
    description: 'You decide who can see the folder. Change its sharing setting in Drive at any time.',
  },
];

export const VERSUS_COLUMNS: readonly VersusColumn[] = [
  {
    heading: 'The usual way',
    bullets: [
      'Guests message you one by one',
      'Large videos are split or compressed',
      'Links get lost in busy chats',
      'You send the same files again and again',
    ],
  },
  {
    heading: 'With FLUXGET',
    highlight: true,
    bullets: [
      'Everyone scans the same code',
      'Files stay in original quality in your Drive',
      'The code is printed where people can see it',
      'You share once',
    ],
  },
];

export const HOME_FAQS: readonly FaqItem[] = [
  {
    question: 'Do guests need to install an app?',
    answer: 'No. A phone camera and a browser are enough.',
  },
  {
    question: 'Where are the photos kept?',
    answer: 'In your own Google Drive. FLUXGET creates and manages the QR and share links.',
  },
  {
    question: 'Who can open the album?',
    answer: 'With “Anyone with the link” turned on, anyone who has the link or scans the code can open it. Share it with care.',
  },
  {
    question: 'How long does a day pass QR work?',
    answer: 'Spark is valid for 24 hours, Event for 48 hours and Party for 72 hours.',
  },
  {
    question: 'Can I print the QR?',
    answer: 'Yes. Print it on banners, cards, tables or invitations. Test one scan before printing many.',
  },
];

export const FEATURES_LIST: readonly SiteFeature[] = [
  { num: '01', title: 'QR for every album', description: 'Instant, printable QR codes for each event or folder.' },
  { num: '02', title: 'Scan to get', description: 'Guests open photos and videos straight from their phone camera.' },
  { num: '03', title: 'Google Drive powered', description: 'Original quality files, stored in your own Drive.' },
  { num: '04', title: 'Secure login', description: 'Account-based access so only you create and manage shares.' },
  { num: '05', title: 'Admin panel', description: 'Manage users, suspend accounts and reset passwords easily.' },
  { num: '06', title: 'Clean, bright design', description: 'A white interface that is easy to read at your venue.' },
  { num: '07', title: 'Print-ready', description: 'Print the QR on banners, cards, tables or invitations.' },
  { num: '08', title: 'Share history', description: 'Keep every album and QR in one tidy dashboard.' },
  { num: '09', title: 'Works everywhere', description: 'Any phone, any browser. No app install required.' },
];

export const HOW_IT_WORKS_STEPS: readonly StepItem[] = [
  {
    num: '01',
    title: 'Log in to FLUXGET',
    description: 'Create your account in seconds and open your dashboard.',
  },
  {
    num: '02',
    title: 'Upload to Google Drive',
    description: 'Drop photos and videos into a Drive folder and set it to “Anyone with the link”.',
  },
  {
    num: '03',
    title: 'Generate your QR',
    description: 'Paste the Drive link, name the album and FLUXGET instantly creates a printable QR.',
  },
  {
    num: '04',
    title: 'Guests scan & get',
    description: 'Anyone scans with their phone camera and lands directly on their photos and videos.',
  },
];

export const PRICING_DATA: Record<PricingPeriod, PricingTierGroup> = {
  day: {
    unit: '/ day',
    plans: [
      { name: 'Spark', price: '49', features: ['1 album', 'Up to 200 files', 'QR valid 24 hours', 'Email support'] },
      {
        name: 'Event',
        price: '149',
        features: ['3 albums', 'Up to 1,000 files', 'QR valid 48 hours', 'Custom album names'],
        popular: true,
      },
      { name: 'Party', price: '299', features: ['10 albums', 'Unlimited files', 'QR valid 72 hours', 'Priority support'] },
    ],
  },
  month: {
    unit: '/ month',
    plans: [
      { name: 'Starter', price: '199', features: ['5 albums / month', 'Up to 2,000 files', 'Standard QR', 'Email support'] },
      {
        name: 'Pro',
        price: '499',
        features: ['25 albums / month', 'Unlimited files', 'Branded QR', 'Share history'],
        popular: true,
      },
      {
        name: 'Studio',
        price: '999',
        features: ['Unlimited albums', 'Unlimited files', 'Branded QR + print kit', 'Priority support'],
      },
    ],
  },
  year: {
    unit: '/ year',
    plans: [
      {
        name: 'Starter',
        price: '1,999',
        features: ['5 albums / month', 'Up to 2,000 files', 'Standard QR', 'Email support'],
        save: '2 months free',
      },
      {
        name: 'Pro',
        price: '4,999',
        features: ['25 albums / month', 'Unlimited files', 'Branded QR', 'Share history'],
        popular: true,
        save: '2 months free',
      },
      {
        name: 'Studio',
        price: '9,999',
        features: ['Unlimited albums', 'Unlimited files', 'Branded QR + print kit', 'Priority support'],
        save: '2 months free',
      },
    ],
  },
};

export const PRICING_FAQS: readonly FaqItem[] = [
  {
    question: 'Do my guests need an account?',
    answer: 'No. Guests scan your QR code with any phone camera and open the gallery right away.',
  },
  {
    question: 'Where are my files stored?',
    answer: 'In your own Google Drive. FLUXGET connects to your Drive so your original photos stay in your account.',
  },
  {
    question: 'What happens when my album expires?',
    answer: 'When the plan window (7, 15, or 30 days) ends, the temporary FLUXGET gallery link closes and is removed from FLUXGET.',
  },
  {
    question: 'Are my Google Drive photos deleted automatically?',
    answer: 'No. Your original photos and folders in Google Drive remain untouched unless you explicitly choose to delete them.',
  },
  {
    question: 'Can I upgrade or switch plans?',
    answer: 'Yes. Message us on WhatsApp anytime to switch between Mini, Standard, and Premium monthly plans.',
  },
  {
    question: 'Can I create unlimited events?',
    answer: 'Yes. All monthly plans allow unlimited event creation. Retention applies separately to each published album.',
  },
];

export const ABOUT_CARDS: readonly SimpleCardItem[] = [
  {
    title: 'Our mission',
    description: 'Make delivering memories as easy as showing a code.',
  },
  {
    title: 'Built for niche communities',
    description: 'Photographers, organisers, colleges and small businesses who need speed without complexity.',
  },
  {
    title: 'Privacy first',
    description: 'Your media stays in your Drive. You decide who can see it.',
  },
];
