import { useEffect, useState } from 'react';
import { MenuBar } from '../os/widgets.jsx';
import { useOS } from '../os/OS.jsx';

export const GRMAGAZIN_TERMS_URL = 'https://grmagazin.blogspot.com/p/privacy-policy-terms-of-use.html';

const TOPICS = [
  ['Welcome', 'Welcome to WinBox 95 — Retro Nostalgia.\n\nThis desktop runs completely inside your browser. Programs are loaded the first time you start them. Your files, settings and DOS game data are stored locally in your browser - nothing is sent to a server.\n\nDouble-click an icon on the desktop (or tap it on a touch screen) to start a program.'],
  ['The desktop & taskbar', 'Drag icons to rearrange them; right-click the desktop for Arrange Icons, New and Properties.\n\nThe taskbar shows one button for each open window. Click a button to bring its window to the front, click the active one to minimize it, or right-click for Restore / Minimize / Maximize / Close.\n\nRight-click the taskbar to Cascade or Tile windows. Double-click the clock to open Date/Time.\n\nThe speaker icon mutes system sounds; the corner icon toggles full-screen.'],
  ['Windows', 'Drag a title bar to move a window and drag any edge or corner to resize it. Double-click the title bar to maximize or restore. Click the program icon at the left of the title bar for the system menu; double-click it to close.\n\nOn small screens windows open maximized so they are easy to use.'],
  ['Files and folders', 'Open My Computer or Windows Explorer to manage the virtual C: drive. You can create, rename, copy, cut, paste, drag-and-drop, delete and restore items. Deleted items go to the Recycle Bin.\n\nOpen Recycle Bin to Restore or Delete deleted items one by one, or switch to the "Cache & Temp Files" tab to clean individual temporary files, cached ROM downloads, unused wallpapers, and browser caches one by one.\n\nTo set your own local desktop background, right-click the desktop -> Properties -> Load from PC... (or drop an image onto the preview monitor).'],
  ['WinBox Notes, WinBox Pad, WinBox Paint & Calculator', 'WinBox Notes, WinBox Pad & WinBox Paint can open and save files on BOTH the virtual Drive C: (IndexedDB) AND your real local PC (Ctrl+Shift+O to open from PC, Ctrl+Shift+S / Save As -> "Local" folder to download directly).\n\nWinBox Notes automatically enables a lightweight smart HTML syntax highlighter when editing .html/.htm files (Format > HTML Highlight) and can preview HTML straight in WinBox Explorer.\n\nWinBox Pad supports Rich Text (.rtf), standalone HTML (.html), and cross-browser HTML + images/ folder ZIP packages (.zip) — including Selected Text Color, Selected Text Background/Highlight Color, and embedded pictures.\n\nWinBox Paint includes all 16 classic tools (Free-Form & Rectangular Select with Move/Resize/Copy/Cut/Paste/Delete, Transparent vs Opaque selection, Curve & Polygon shapes), 0.5x-4x Magnifier Zoom, Image > Crop to Selection, Stretch & Skew, and Save As with BMP, PNG, GIF, JPG, WebP formats, 70%-100% quality, and direct "Local" download.\n\nCalculator has Standard and Scientific views (View menu) and works with the keyboard.'],
  ['Smart Office Inter-App Send & Receive', 'WinBox Explorer, WinBox Pad, WinBox Notes, and WinBox Paint share a unified Send menu (immediately before Help) powered by SmartTransfer.\n\n• Smart Selection: Selected text or selected image is sent automatically; otherwise the full document or image picker is used.\n• Smart Receive Toast: Incoming transfers pop up a native notification with Open, Insert, Append, or Dismiss options and never silently overwrite existing content.\n• WinBox Pad <-> WinBox Notes: Send TXT or HTML with automatic HTML syntax highlighting in WinBox Notes, or send syntax-colored HTML back into WinBox Pad.\n• WinBox Paint <-> WinBox Pad / WinBox Explorer: Transfer full-resolution binary images seamlessly, preserving original dimensions and aspect ratio.\n• View or clear cached transfers anytime via Send > Transfer History & Cache.'],
  ['WinBox Explorer', 'Browse web sites or open local files directly from your device (click 📂 Open File/PDF, press Ctrl+O, or drag-and-drop onto the browser).\n\nSupported local formats include PDF documents (built-in offline PDF.js renderer + Native view + Tab open), HTML/XHTML, HTML+Images ZIP packages, RTF, SVG, images, text, and audio/video.\n\nUse the 🔓 Unblock / Proxy toolbar button or View > Security Level (Low/Compatible by default) to load websites that normally block frames and remote PDF URLs, or use the Send menu to open filtered TXT, HTML, Images (PNG/JPG/JPEG/WEBP/GIF), and PDFs directly.'],
  ['WinBox Player & Sound Recorder', 'WinBox Player plays local audio or video files (MP3, WAV, OGG, MP4, WebM) from Drive C:, local PC files, or zero-copy mounted PC media folders (File > Mount PC Media Folder...).\n\nFeatures:\n• M3U Import & Export (File menu or drag-and-drop .m3u/.m3u8)\n• Compact Winamp-style skin (View > Winamp Compact Skin or click Winamp button)\n• 5-Band WebAudio Equalizer with presets (Rock, Pop, Classical, Bass Boost, Win95 Warm).\n\nSound Recorder (Start > Programs > Accessories > Sound Recorder) records WAV audio from your microphone or generates a retro chime, displays a live waveform, supports Reverse/Echo/2x/0.5x effects, and saves .wav files to C:\\Windows\\Media or your PC.'],
  ['Virtual Drive Manager & Disk Inspector', 'Open Start > Programs > System Tools > Virtual Drive Manager (or My Computer) for one consistent interface covering A: Floppy, C: Virtual Hard Disk, D: CD-ROM, and E:+ Removable / Zero-Copy PC Folders.\n\n• Mount local PC folders zero-copy so large ISOs, ROMs, and media stay on your PC without filling browser storage.\n• Disk & ZIP Inspector inspects ZIP archives and FAT12 floppies, extracts files to Drive C:, and creates standard 1.44 MB FAT12 bootable floppy images.'],
  ['System Resource Monitor & Backup', 'Right-click the Taskbar > Task Manager or open Start > Programs > System Tools > Resource Monitor to inspect live UI frame timing/jitter, JS memory usage, Virtual C: storage quota, mounted drives, and active windows (Switch To / End Task).\n\nOpen Control Panel > System > Storage to export or restore a complete .ZIP backup of Drive C:, wallpapers, playlists, and settings.'],
  ['Games', 'Retro Solitaire, Retro Mines, FreeCell, Hearts, Tetris and Snake are fully playable. See the Game menu in each for options.\n\nTetris: arrows to move/rotate, Space to drop, P to pause. Snake: arrows or WASD. Retro Mines: right-click (or long-press) to flag.'],
  ['DOSBox & Retro Computers', 'Open "DOSBox & Retro" for built-in WebAssembly simulator cores (DOSBox / Win95 CD, Commodore Amiga, Amstrad CPC, Commodore 64, ZX Spectrum, and Atari ST).\n\nNo ROMs or firmware are bundled in the app:\n• Open local files, mount a zero-copy PC folder, or use the Multi-Disk Swapper queue (+ Queue Disks...).\n• Configure Per-ROM cycles, sound card (SB16/AdLib/GUS), aspect ratio, and custom AUTOEXEC lines.\n• Store your own firmware in C:\\BIOS and save states in C:\\Saves via Simulator > BIOS & Saves Manager.\n• Export/Import portable personal Web Link lists (.json).'],
  ['Keyboard shortcuts', 'Alt+F4 - close the active window\nAlt+Tab - switch windows\nCtrl+Esc - open the Start menu\nF1 - this help\nEnter / Delete / F2 / Ctrl+C / Ctrl+X / Ctrl+V - in Explorer\nCtrl+S / Ctrl+O / Ctrl+N - Save / Open C: / New in WinBox Notes, WinBox Pad & WinBox Paint\nCtrl+Shift+O / Ctrl+Shift+S - Open from / Save to Local PC\nCtrl+Z - Undo'],
  ['Retro Prompt', 'Type HELP for a list of supported commands: DIR, CD, MD, RD, DEL, COPY, MOVE, REN, TYPE, CLS, ECHO, VER, DATE, TIME, MEM, TREE, EDIT, START and more. You can also launch programs such as NOTEPAD, WORDPAD, DRIVES, SNDREC32, SYSMON or CALC by name.'],
  [
    'Terms & Privacy (GRMagazin WinBox)',
    'GRMagazin WinBox — Terms of Use & Privacy Policy\n\nWinBox 95 is part of the GRMagazin digital newspaper and web utilities suite (grmagazin.blogspot.com).\n\n1. Acceptance of Terms\nAccessing or using GRMagazin WinBox and related GRMagazin web pages or social media channels constitutes full, unconditional acceptance of these Terms of Use and Privacy Policy. If you do not agree with any provision, please discontinue use.\n\n2. Local-First Data & Optional Gemini API Key\n• Your Drive C: documents, Paint canvases, playlists, and desktop preferences are stored locally in your browser (IndexedDB / localStorage).\n• If you enter a personal Gemini API key in Office Assistant > Word AI, it is stored solely in your browser localStorage ("winbox_gemini_api_key") and forwarded only with your Word AI requests — never logged or persisted by the server.\n• Security note: Because browser localStorage keys can be read by browser scripts/extensions or anyone using the same browser profile, use Delete when finished on shared devices.\n• You can wipe temporary files, transfer history, and assistant caches anytime using "Clean Cache" in Office Assistant or Recycle Bin > Cache & Temp Files.\n\n3. Access, Equipment & External Services\nYou are responsible for your own internet connection, browser environment, and compliance with third-party terms when using external features (Google AI Studio API keys, live joke APIs, or WinBox Explorer browsing).\n\n4. Intellectual Property (GRMagazin Copyright)\nAll original content, editorial texts, designs, graphics, software, and media published by GRMagazin are protected under Greek, EU, and international intellectual property law.\n• Republishing excerpts (up to 1–3 introductory paragraphs) is permitted only with clear attribution and an active clickable link back to the original GRMagazin source.\n• Full reproduction, commercial reuse, automated scraping, or redistribution without prior written consent is strictly prohibited.\n• You may store one copy locally solely for personal, non-commercial use while preserving copyright and source notices.\n\n5. User Submissions & Comments\nAny comments or publications posted through linked Google/Blogger or social accounts must obey applicable law and remain the sole responsibility of the submitting user.\n\n6. Disclaimer & Availability\nGRMagazin WinBox is provided "as is" without warranties of uninterrupted availability, and bears no liability for network outages, browser storage clearing, or third-party service disruptions.',
    GRMAGAZIN_TERMS_URL,
  ],
];

const TERMS_TOPIC_IDX = TOPICS.length - 1;

export default function Help({ win, props }) {
  const os = useOS();
  const [i, setI] = useState(() => (props?.topic === 'terms' ? TERMS_TOPIC_IDX : 0));

  useEffect(() => {
    if (props?.topic === 'terms') {
      setI(TERMS_TOPIC_IDX);
    }
  }, [props?.topic, win.nonce]);

  const current = TOPICS[i] || TOPICS[0];

  return (
    <div className="app">
      <MenuBar menus={[{ label: '&File', items: [{ label: 'E&xit', onClick: () => os.close(win.id) }] }, { label: '&Options', items: TOPICS.map((t, k) => ({ label: t[0], onClick: () => setI(k) })) }]} />
      <div className="help-wrap">
        <div className="field help-list">{TOPICS.map((t, k) => <div key={k} className={'fd-item ' + (k === i ? 'sel' : '')} onClick={() => setI(k)}>📖 {t[0]}</div>)}</div>
        <div className="field help-body">
          <h3>{current[0]}</h3>
          {current[2] && (
            <div className="help-ext-bar">
              <a
                className="btn help-ext-link"
                href={current[2]}
                target="_blank"
                rel="noopener noreferrer"
              >
                🌐 Read Official GRMagazin Policy Online ↗
              </a>
              <button
                type="button"
                className="btn"
                onClick={() => os.open('recycle')}
              >
                🧹 Cache &amp; Recycle Bin
              </button>
            </div>
          )}
          <p style={{ whiteSpace: 'pre-wrap' }}>{current[1]}</p>
        </div>
      </div>
    </div>
  );
}

