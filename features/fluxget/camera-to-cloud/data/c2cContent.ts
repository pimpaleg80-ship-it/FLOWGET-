export const C2C_ASSETS = {
  cameraHero: '/assets/camera-to-cloud/camera-hero.webp',
  samples: [
    {
      id: 'wedding',
      src: '/assets/camera-to-cloud/sample-wedding.webp',
      alt: 'Editorial wedding couple portrait delivered via Camera-to-Cloud',
      filename: 'IMG_1024.JPG',
      caption: 'Wedding Portraits',
    },
    {
      id: 'event',
      src: '/assets/camera-to-cloud/sample-event.webp',
      alt: 'Indian wedding reception celebration delivered via Camera-to-Cloud',
      filename: 'IMG_1025.JPG',
      caption: 'Reception Stage',
    },
    {
      id: 'portrait',
      src: '/assets/camera-to-cloud/sample-portrait.webp',
      alt: 'Editorial window-light portrait delivered via Camera-to-Cloud',
      filename: 'IMG_1026.JPG',
      caption: 'Candid Portrait',
    },
  ],
} as const;

export const C2C_COPY = {
  hero: {
    heading: 'From camera to cloud.',
    headingAccent: 'In seconds.',
    supporting: 'Capture the moment. FLUXGET delivers your photos directly to your event gallery.',
    connectAction: 'Connect Camera',
  },
  highlights: [
    {
      id: 'automatic',
      title: 'Automatic Transfer',
      description: 'Photos move from your camera to FLUXGET.',
    },
    {
      id: 'instant',
      title: 'Instant Gallery',
      description: 'Uploaded photos become available in your event gallery.',
    },
    {
      id: 'multi-camera',
      title: 'Multiple Cameras',
      description: 'Connect compatible cameras to the same event workflow.',
    },
  ],
  gallery: {
    heading: 'Made for your camera. Ready for the cloud.',
    description: 'Explore compatible professional cameras and connect your photography equipment to FLUXGET.',
    searchPlaceholder: 'Search your camera model...',
  },
  howItWorks: {
    heading: 'How Camera-to-Cloud Works',
    steps: [
      {
        title: '1. Select your camera & event',
        description: 'Pick your Canon, Sony, Nikon, or Fujifilm body and choose the FLUXGET event gallery.',
      },
      {
        title: '2. Pair your computer once',
        description: 'Run FLUXGET Camera Bridge on your laptop on the same private Wi-Fi or hotspot.',
      },
      {
        title: '3. Shoot and deliver live',
        description: 'Every photo is stored in your Google Drive and appears in your QR gallery automatically.',
      },
    ],
  },
  cta: {
    heading: 'Ready to shoot straight to your gallery?',
    description: 'Connect your camera in under two minutes and deliver photos while the event is still happening.',
    button: 'Connect Your Camera',
  },
} as const;
