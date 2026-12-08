export type CameraBrand = 'Canon' | 'Sony' | 'Nikon' | 'Fujifilm';

export type CompatibilityStatus =
  | 'listed'
  | 'tested'
  | 'requires_accessory'
  | 'needs_verification'
  | 'limited_support';

export type ConnectionMethod = 'Wi-Fi (LAN)' | 'Wired Ethernet' | 'USB Tethering' | 'FTPS (TLS)';

export interface CameraModelSpec {
  id: string;
  brand: CameraBrand;
  modelName: string;
  ftpAvailable: boolean;
  connectionMethods: ConnectionMethod[];
  requiredAccessories: string[];
  firmwareRequirement: string | null;
  supportedFormats: string[];
  compatibilityStatus: CompatibilityStatus;
  knownLimitations: string[];
  setupSteps: string[];
}

export interface SupportedPhotoFormat {
  ext: string;
  mime: string;
  label: string;
  isRaw: boolean;
  sharpPreviewSupported: boolean;
}

export const SUPPORTED_C2C_FORMATS: SupportedPhotoFormat[] = [
  { ext: 'jpg', mime: 'image/jpeg', label: 'JPEG', isRaw: false, sharpPreviewSupported: true },
  { ext: 'jpeg', mime: 'image/jpeg', label: 'JPEG', isRaw: false, sharpPreviewSupported: true },
  { ext: 'heif', mime: 'image/heif', label: 'HEIF', isRaw: false, sharpPreviewSupported: true },
  { ext: 'heic', mime: 'image/heic', label: 'HEIC', isRaw: false, sharpPreviewSupported: true },
  { ext: 'cr2', mime: 'image/x-canon-cr2', label: 'Canon CR2 RAW', isRaw: true, sharpPreviewSupported: false },
  { ext: 'cr3', mime: 'image/x-canon-cr3', label: 'Canon CR3 RAW', isRaw: true, sharpPreviewSupported: false },
  { ext: 'nef', mime: 'image/x-nikon-nef', label: 'Nikon NEF RAW', isRaw: true, sharpPreviewSupported: false },
  { ext: 'nrw', mime: 'image/x-nikon-nrw', label: 'Nikon NRW RAW', isRaw: true, sharpPreviewSupported: false },
  { ext: 'arw', mime: 'image/x-sony-arw', label: 'Sony ARW RAW', isRaw: true, sharpPreviewSupported: false },
  { ext: 'raf', mime: 'image/x-fuji-raf', label: 'Fujifilm RAF RAW', isRaw: true, sharpPreviewSupported: false },
  { ext: 'dng', mime: 'image/x-adobe-dng', label: 'Adobe DNG RAW', isRaw: true, sharpPreviewSupported: false },
];

export const COMPATIBILITY_LABELS: Record<CompatibilityStatus, string> = {
  listed: 'Listed (Awaiting Physical Test)',
  tested: 'Physically Tested',
  requires_accessory: 'Requires Accessory',
  needs_verification: 'Needs Physical Verification',
  limited_support: 'Limited Support',
};

const canonSteps = (model: string, extraNote?: string): string[] => [
  `On your ${model}, open MENU → Network (purple/blue tab) → Wi-Fi / LAN settings and enable Wi-Fi or Wired LAN on the same private network as your computer.`,
  'Go to Connection settings / Network settings → FTP transfer → Add a new FTP server configuration.',
  'Select Passive Mode: Enable (recommended for local Wi-Fi/hotspot), and set Encryption/FTPS only if you configured TLS certificates on the Bridge.',
  'Enter the Server Address (LAN IP) and Port shown in Step 4, then enter the unique FTP Username and Password.',
  'Set Destination Folder to "/" (root) so the Camera Bridge routes files directly to your selected FLUXGET event.',
  'Enable Automatic Transfer (Transfer with SET / Auto transfer after shooting) and run "Test Connection" on the camera.',
  ...(extraNote ? [extraNote] : []),
];

const sonySteps = (model: string, menuVariant: 'modern' | 'gen4'): string[] => [
  menuVariant === 'modern'
    ? `On your ${model}, open Menu → Network (green globe) → Wi-Fi / Wired LAN and connect to the same private Wi-Fi or hotspot as your laptop.`
    : `On your ${model}, open Menu → Network1 → Wi-Fi Settings / Access Point Set and connect to the same private Wi-Fi as your laptop.`,
  menuVariant === 'modern'
    ? 'Open Network → Transfer/Remote → FTP Transfer Func. → Server Settings and pick an empty Server slot.'
    : 'Open Network1 → FTP Transfer Func. → Server Settings and pick an empty Server slot.',
  'Enter Host Name (your Bridge LAN IP), Port (shown in Step 4), Secure Protocol: Off (or On if Bridge FTPS is configured), and User/Password from Step 4.',
  'Set Directory to "/" and Passive Mode to On.',
  'Turn FTP Transfer Func. → FTP Function: On, and set Auto Transfer: On so every shutter click uploads automatically.',
  'Tip: Shoot JPEG or RAW+JPEG if you want instant WebP previews in the QR gallery; RAW-only files are preserved safely in Google Drive.',
];

const nikonSteps = (model: string, restrictionNote: string): string[] => [
  `On your ${model}, open the Network Menu → Connect to FTP server → Network settings → Create profile (FTP).`,
  'Connect the camera to the same local private Wi-Fi, hotspot, or Ethernet LAN as the FLUXGET Camera Bridge (do NOT expose FTP to the public internet).',
  'Enter the Bridge LAN IP as Server Address, set Port to the Bridge FTP Port, and enter your unique Username and Password.',
  'Enable PASV (Passive Mode) and leave Folder as "/" (or blank).',
  'Enable Network Menu → Connect to FTP server → Options → Auto send to upload photos automatically after capture.',
  restrictionNote,
];

const fujifilmSteps = (model: string): string[] => [
  `Attach the mandatory Fujifilm FT-XH File Transmitter Grip to your ${model} before configuring FTP.`,
  'Connect via Wired LAN (Ethernet on FT-XH), Wireless LAN, or supported USB tethering on the same private network as the Camera Bridge.',
  'Open MENU → NETWORK/USB SETTING → CONNECTION SETTING and create a new FTP connection profile.',
  'Enter the Bridge LAN IP, FTP Port, Username, and Password from Step 4. Enable Passive Mode if prompted.',
  'Set Destination Folder to "/" and enable Auto Image Transfer in FTP settings, then test the connection.',
];

export const CAMERA_REGISTRY: CameraModelSpec[] = [
  // Canon — 7 bodies
  {
    id: 'canon-eos-r1',
    brand: 'Canon',
    modelName: 'EOS R1',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'Wired Ethernet', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'CR3'],
    compatibilityStatus: 'listed',
    knownLimitations: ['Awaiting physical camera verification; verify passive port range on venue Wi-Fi.'],
    setupSteps: canonSteps('EOS R1'),
  },
  {
    id: 'canon-eos-r3',
    brand: 'Canon',
    modelName: 'EOS R3',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'Wired Ethernet', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'CR3'],
    compatibilityStatus: 'listed',
    knownLimitations: ['CR3 RAW originals are preserved in Drive; instant gallery previews require JPEG or HEIF.'],
    setupSteps: canonSteps('EOS R3'),
  },
  {
    id: 'canon-eos-r5',
    brand: 'Canon',
    modelName: 'EOS R5',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'CR3'],
    compatibilityStatus: 'listed',
    knownLimitations: ['Built-in Wi-Fi only (2.4/5 GHz); WFT-R10B required for wired Ethernet.'],
    setupSteps: canonSteps('EOS R5'),
  },
  {
    id: 'canon-eos-r5-mark-ii',
    brand: 'Canon',
    modelName: 'EOS R5 Mark II',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'CR3'],
    compatibilityStatus: 'listed',
    knownLimitations: ['CR3 RAW originals are preserved in Drive; instant gallery previews require JPEG or HEIF.'],
    setupSteps: canonSteps('EOS R5 Mark II'),
  },
  {
    id: 'canon-eos-r6',
    brand: 'Canon',
    modelName: 'EOS R6',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'CR3'],
    compatibilityStatus: 'listed',
    knownLimitations: ['Built-in Wi-Fi transfer; disable Wi-Fi power saving during long shoots.'],
    setupSteps: canonSteps('EOS R6'),
  },
  {
    id: 'canon-eos-r6-mark-ii',
    brand: 'Canon',
    modelName: 'EOS R6 Mark II',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'CR3'],
    compatibilityStatus: 'listed',
    knownLimitations: ['CR3 RAW originals are preserved in Drive; shoot RAW+JPEG for instant gallery previews.'],
    setupSteps: canonSteps('EOS R6 Mark II'),
  },
  {
    id: 'canon-eos-1dx-mark-iii',
    brand: 'Canon',
    modelName: 'EOS-1D X Mark III',
    ftpAvailable: true,
    connectionMethods: ['Wired Ethernet', 'Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: ['WFT-E9 (only if using 5 GHz wireless; built-in Gigabit Ethernet included)'],
    firmwareRequirement: 'Firmware 1.2.0 or later required',
    supportedFormats: ['JPEG', 'HEIF', 'CR3'],
    compatibilityStatus: 'listed',
    knownLimitations: ['Requires Firmware 1.2.0 or later for full FTP/FTPS transfer enhancements.'],
    setupSteps: canonSteps('EOS-1D X Mark III', 'Important: Verify your body is running Firmware 1.2.0 or later before enabling automatic FTP.'),
  },

  // Sony — 8 bodies
  {
    id: 'sony-a1',
    brand: 'Sony',
    modelName: 'Alpha 1',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'Wired Ethernet', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'ARW'],
    compatibilityStatus: 'listed',
    knownLimitations: ['ARW RAW is preserved in Drive; select JPEG or RAW+JPEG for instant gallery thumbnails.'],
    setupSteps: sonySteps('Alpha 1', 'modern'),
  },
  {
    id: 'sony-a1-ii',
    brand: 'Sony',
    modelName: 'Alpha 1 II',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'Wired Ethernet', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'ARW'],
    compatibilityStatus: 'listed',
    knownLimitations: ['Awaiting physical camera verification on latest firmware.'],
    setupSteps: sonySteps('Alpha 1 II', 'modern'),
  },
  {
    id: 'sony-a9-ii',
    brand: 'Sony',
    modelName: 'Alpha 9 II',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'Wired Ethernet', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'ARW'],
    compatibilityStatus: 'listed',
    knownLimitations: ['Uses legacy Sony Network1 menu layout; no HEIF support on Alpha 9 II.'],
    setupSteps: sonySteps('Alpha 9 II', 'gen4'),
  },
  {
    id: 'sony-a9-iii',
    brand: 'Sony',
    modelName: 'Alpha 9 III',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'Wired Ethernet', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'ARW'],
    compatibilityStatus: 'listed',
    knownLimitations: ['High-burst shooting queues locally in Camera Bridge and uploads in order.'],
    setupSteps: sonySteps('Alpha 9 III', 'modern'),
  },
  {
    id: 'sony-a7-iv',
    brand: 'Sony',
    modelName: 'Alpha 7 IV',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'ARW'],
    compatibilityStatus: 'listed',
    knownLimitations: ['Built-in Wi-Fi 2.4/5 GHz; use a private venue hotspot for reliable transfer speeds.'],
    setupSteps: sonySteps('Alpha 7 IV', 'modern'),
  },
  {
    id: 'sony-a7r-v',
    brand: 'Sony',
    modelName: 'Alpha 7R V',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'ARW'],
    compatibilityStatus: 'listed',
    knownLimitations: ['61 MP files may take longer over Wi-Fi; 5 GHz hotspot recommended.'],
    setupSteps: sonySteps('Alpha 7R V', 'modern'),
  },
  {
    id: 'sony-a7s-iii',
    brand: 'Sony',
    modelName: 'Alpha 7S III',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'ARW'],
    compatibilityStatus: 'listed',
    knownLimitations: ['Phase-1 Camera-to-Cloud syncs still photos; video clips are skipped.'],
    setupSteps: sonySteps('Alpha 7S III', 'modern'),
  },
  {
    id: 'sony-a7c-ii',
    brand: 'Sony',
    modelName: 'Alpha 7C II',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'ARW'],
    compatibilityStatus: 'listed',
    knownLimitations: ['Uses modern Sony Network menu; ARW RAW preserved without WebP thumbnail.'],
    setupSteps: sonySteps('Alpha 7C II', 'modern'),
  },

  // Nikon — 5 bodies
  {
    id: 'nikon-z9',
    brand: 'Nikon',
    modelName: 'Z9',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'Wired Ethernet', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'NEF'],
    compatibilityStatus: 'needs_verification',
    knownLimitations: [
      'Nikon official docs note restrictions for internet FTP and third-party FTP servers. Physical compatibility testing is required.',
      'Use local private LAN only; verify port 21 vs custom port in camera firmware.',
    ],
    setupSteps: nikonSteps(
      'Z9',
      'Nikon Notice: Official Nikon documentation restricts internet FTP and certain third-party FTP servers. Test physically on your Z9 over local LAN before an event.',
    ),
  },
  {
    id: 'nikon-z8',
    brand: 'Nikon',
    modelName: 'Z8',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'NEF'],
    compatibilityStatus: 'needs_verification',
    knownLimitations: [
      'Nikon official docs note restrictions for internet FTP and third-party FTP servers. Physical compatibility testing is required.',
    ],
    setupSteps: nikonSteps(
      'Z8',
      'Nikon Notice: Official Nikon documentation restricts internet FTP and certain third-party FTP servers. Test physically on your Z8 over local LAN before an event.',
    ),
  },
  {
    id: 'nikon-z6iii',
    brand: 'Nikon',
    modelName: 'Z6III',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'NEF'],
    compatibilityStatus: 'needs_verification',
    knownLimitations: [
      'Nikon official docs note restrictions for internet FTP and third-party FTP servers. Physical compatibility testing is required.',
    ],
    setupSteps: nikonSteps(
      'Z6III',
      'Nikon Notice: Official Nikon documentation restricts internet FTP and certain third-party FTP servers. Test physically on your Z6III over local LAN before an event.',
    ),
  },
  {
    id: 'nikon-zf',
    brand: 'Nikon',
    modelName: 'Z f',
    ftpAvailable: true,
    connectionMethods: ['Wi-Fi (LAN)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'NEF'],
    compatibilityStatus: 'needs_verification',
    knownLimitations: ['Awaiting physical FTP verification with FLUXGET Camera Bridge.'],
    setupSteps: nikonSteps(
      'Z f',
      'Ensure your Z f is on a private Wi-Fi/hotspot and run a test transfer before shooting.',
    ),
  },
  {
    id: 'nikon-d6',
    brand: 'Nikon',
    modelName: 'D6',
    ftpAvailable: true,
    connectionMethods: ['Wired Ethernet', 'Wi-Fi (LAN)', 'FTPS (TLS)'],
    requiredAccessories: [],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'NEF'],
    compatibilityStatus: 'needs_verification',
    knownLimitations: ['Built-in Ethernet & Wi-Fi; awaiting physical verification with Camera Bridge.'],
    setupSteps: nikonSteps(
      'D6',
      'Use Setup Menu → Network → Choose hardware (Wired LAN or Wireless LAN) and verify passive FTP transfer.',
    ),
  },

  // Fujifilm — 2 bodies
  {
    id: 'fujifilm-x-h2s',
    brand: 'Fujifilm',
    modelName: 'X-H2S',
    ftpAvailable: true,
    connectionMethods: ['Wired Ethernet', 'Wi-Fi (LAN)', 'USB Tethering', 'FTPS (TLS)'],
    requiredAccessories: ['FT-XH File Transmitter Grip (Mandatory)'],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'RAF'],
    compatibilityStatus: 'requires_accessory',
    knownLimitations: [
      'FT-XH File Transmitter Grip is mandatory for FTP transfer.',
      'RAF RAW originals are preserved in Drive; shoot RAW+JPEG for instant gallery previews.',
    ],
    setupSteps: fujifilmSteps('X-H2S'),
  },
  {
    id: 'fujifilm-x-h2',
    brand: 'Fujifilm',
    modelName: 'X-H2',
    ftpAvailable: true,
    connectionMethods: ['Wired Ethernet', 'Wi-Fi (LAN)', 'USB Tethering', 'FTPS (TLS)'],
    requiredAccessories: ['FT-XH File Transmitter Grip (Mandatory)'],
    firmwareRequirement: null,
    supportedFormats: ['JPEG', 'HEIF', 'RAF'],
    compatibilityStatus: 'requires_accessory',
    knownLimitations: [
      'FT-XH File Transmitter Grip is mandatory for FTP transfer.',
      '40 MP files transfer fastest over Wired LAN or USB tethering via FT-XH.',
    ],
    setupSteps: fujifilmSteps('X-H2'),
  },
];

export function getCameraById(modelId: string): CameraModelSpec | undefined {
  return CAMERA_REGISTRY.find((c) => c.id === modelId);
}

export function getFormatByFilename(filename: string): SupportedPhotoFormat | undefined {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return SUPPORTED_C2C_FORMATS.find((f) => f.ext === ext);
}
