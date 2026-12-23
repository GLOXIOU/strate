export const APPS = {
  bambu: { name: 'Bambu Studio', family: 'bambu', url: 'https://bambulab.com/download/studio', dirs: ['Bambu Studio'], exe: /^bambu-studio\.exe$/i, conf: ['BambuStudio', 'BambuStudio.conf'] },
  orca: { name: 'OrcaSlicer', family: 'bambu', url: 'https://github.com/OrcaSlicer/OrcaSlicer/releases', dirs: ['OrcaSlicer'], exe: /^orca-slicer\.exe$/i, conf: ['OrcaSlicer', 'OrcaSlicer.conf'] },
  creality: { name: 'Creality Print', family: 'bambu', url: 'https://www.creality.com/download', dirs: ['Creality'], exe: /^CrealityPrint\.exe$/i, conf: null },
  anycubic: { name: 'Anycubic Slicer Next', family: 'bambu', url: 'https://anycubic.com/slicerNextDownload', dirs: ['AnycubicSlicerNext', 'Anycubic Slicer Next'], exe: /^AnycubicSlicerNext\.exe$/i, conf: null },
  elegoo: { name: 'ElegooSlicer', family: 'bambu', url: 'https://github.com/elegoo-repo/ElegooSlicer/releases', dirs: ['ElegooSlicer'], exe: /^elegoo-slicer\.exe$/i, conf: null },
  qidi: { name: 'QIDI Studio', family: 'bambu', url: 'https://qidi3d.com/pages/qidi-studio', dirs: ['QIDIStudio', 'QIDI Studio'], exe: /^qidi-studio\.exe$/i, conf: null },
  flashforge: { name: 'Flash Studio', family: 'bambu', url: 'https://wiki.flashforge.com/en/Flash-Studio/Desktop/quick-start-guide', dirs: ['Flashforge', 'Flash Studio', 'Orca-Flashforge'], exe: /^(orca-flashforge|flash-?studio)\.exe$/i, conf: null },
  snapmaker: { name: 'Snapmaker Orca', family: 'bambu', url: 'https://www.snapmaker.com/en-US/snapmaker-orca', dirs: ['Snapmaker_Orca', 'Snapmaker Orca'], exe: /^snapmaker[-_]orca\.exe$/i, conf: null },
  prusa: { name: 'PrusaSlicer', family: 'prusa', url: 'https://www.prusa3d.com/prusaslicer', dirs: ['Prusa3D'], exe: /^prusa-slicer\.exe$/i, conf: null },
  anker: { name: 'eufyMake Studio', family: 'prusa', url: 'https://wiki.eufymake.com/en/software', dirs: ['eufyMake Studio', 'AnkerMake Studio', 'AnkerMake'], exe: /^(eufyMake|AnkerMake) Studio\.exe$/i, conf: null },
};

const MOBILE = {
  bambu: { name: 'Bambu Handy', url: 'https://bambulab.com/download/app' },
  creality: { name: 'Creality Cloud', url: 'https://www.crealitycloud.com/downloads' },
  anycubic: { name: 'Anycubic', url: 'https://anycubic.com/en/appDownload' },
  elegoo: { name: 'ELEGOO Matrix', url: 'https://apps.apple.com/app/id6745138636' },
  flashforge: { name: 'Flash Studio Mobile', url: 'https://apps.apple.com/app/id6475712393' },
  prusa: { name: 'Prusa', url: 'https://www.prusa3d.com/prusa-app/' },
  anker: { name: 'eufyMake', url: 'https://apps.apple.com/app/id1596719700' },
  snapmaker: { name: 'Snapmaker', url: 'https://www.snapmaker.com/en-US/snapmaker-app' },
};

const BRAND = {
  'Bambu Lab': 'bambu', Creality: 'creality', Anycubic: 'anycubic', Elegoo: 'elegoo', QIDI: 'qidi', Flashforge: 'flashforge', Snapmaker: 'snapmaker', Prusa: 'prusa', AnkerMake: 'anker',
};

export const appFor = (brand) => BRAND[brand] || 'orca';
export const mobileFor = (brand) => MOBILE[BRAND[brand]] || null;
