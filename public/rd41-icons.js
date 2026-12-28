/* RD41 icons: replaces emoji / symbol glyphs used as UI icons with hand-drawn line SVG icons (new design only). */
(function(){
'use strict';
const html = document.documentElement;
if (!html.classList.contains('rd41')) return;
const P = {
  check:'<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x:'<path d="M6 6l12 12M18 6 6 18"/>',
  bolt:'<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>',
  sparkle:'<path d="m12 3 1.9 4.6L18.5 9l-4.6 1.9L12 15.5l-1.9-4.6L5.5 9l4.6-1.4z"/><path d="M18.5 15.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z"/>',
  star4:'<path d="M12 3c.6 4.6 2.4 6.4 7 7-4.6.6-6.4 2.4-7 7-.6-4.6-2.4-6.4-7-7 4.6-.6 6.4-2.4 7-7z"/>',
  star:'<path d="M12 3.5 14.6 9l5.9.6-4.4 4 1.3 5.9L12 16.5l-5.4 3 1.3-5.9-4.4-4L9.4 9z"/>',
  right:'<path d="M5 12h14M13 6l6 6-6 6"/>', left:'<path d="M19 12H5M11 6l-6 6 6 6"/>', up:'<path d="M12 19V5M6 11l6-6 6 6"/>', down:'<path d="M12 5v14M6 13l6 6 6-6"/>',
  upright:'<path d="M7 17 17 7M9 7h8v8"/>', chevdown:'<path d="m6 9 6 6 6-6"/>', play:'<path d="M8 5.5v13l10-6.5z"/>', stop:'<rect x="6.5" y="6.5" width="11" height="11" rx="2"/>',
  warn:'<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  lock:'<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  globe:'<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.6 3.6 5.4 3.6 8.5s-1 5.9-3.6 8.5c-2.6-2.6-3.6-5.4-3.6-8.5S9.4 6.1 12 3.5z"/>',
  trophy:'<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v3.5M8.5 20h7M9.5 16.5h5V20h-5z"/>',
  shield:'<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z"/><path d="m9 12 2 2 4-4"/>',
  gem:'<path d="M6.5 4h11l3.5 5-9 11L3 9z"/><path d="M3 9h18M9.5 4 8 9l4 11 4-11-1.5-5"/>',
  brain:'<path d="M9 4.5a3 3 0 0 0-3 3 3 3 0 0 0-1.5 5.3A3 3 0 0 0 8 17.5a2.5 2.5 0 0 0 4 1.5V5.5a2.5 2.5 0 0 0-3-1z"/><path d="M15 4.5a3 3 0 0 1 3 3 3 3 0 0 1 1.5 5.3A3 3 0 0 1 16 17.5a2.5 2.5 0 0 1-4 1.5"/>',
  target:'<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  palette:'<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.9 1.4-1.9-.5-1.2.3-2.4 1.6-2.4H17a3.5 3.5 0 0 0 3.5-3.5c0-5-3.8-9.2-8.5-9.2z"/><circle cx="7.8" cy="11" r="1"/><circle cx="10.5" cy="7.4" r="1"/><circle cx="15" cy="7.8" r="1"/>',
  clipboard:'<rect x="5.5" y="4.5" width="13" height="16" rx="2"/><path d="M9 4.5h6v3H9zM9 11.5h6M9 15h4"/>',
  timer:'<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 1.5M10 2.5h4"/>',
  crown:'<path d="M4 18h16"/><path d="M4.5 16 3.5 7l5 4 3.5-6 3.5 6 5-4-1 9z"/>',
  bulb:'<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
  chat:'<path d="M4.5 5.5h15v10h-9l-4.5 4v-4h-1.5z"/>',
  refresh:'<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4v4.5H15"/>',
  party:'<path d="M4 20 8.5 7.5l8 8z"/><path d="M13 4.5c.5 1.5 0 2.5-1 3M17 7c1.5-.5 2.5 0 3 1M15.5 3.5v1.5M20 11.5h-1.5"/>',
  note:'<path d="M5.5 4h9l4 4v12h-13z"/><path d="M14.5 4v4h4M8.5 12h7M8.5 15.5h5"/>',
  mic:'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  pin:'<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
  chart:'<path d="M4 20V4M4 20h16"/><path d="M8 16v-5M12 16V8M16 16v-3"/>',
  trend:'<path d="M4 18 9 11l4 4 7-9"/><path d="M15 6h5v5"/>',
  gift:'<rect x="4" y="9" width="16" height="11" rx="1.5"/><path d="M3 9h18v3.5H3zM12 9v11M12 9c-1.5-3-5-3.5-5-1.2C7 9 12 9 12 9zm0 0c1.5-3 5-3.5 5-1.2C17 9 12 9 12 9z"/>',
  rocket:'<path d="M14 4c3.5 0 6 2.5 6 6-1.5 3.5-5 6.5-8 8l-6-6c1.5-3 4.5-6.5 8-8z"/><circle cx="14.5" cy="9.5" r="1.6"/><path d="M6 12l-2.5.5L6 15M12 18l-.5 2.5L9 18M5.5 18.5l2-2"/>',
  speaker:'<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  mute:'<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
  hand:'<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V11M11 10V5a1.5 1.5 0 0 1 3 0v5.5M14 10.5V7a1.5 1.5 0 0 1 3 0v6.5c0 4-2.5 7-6.5 7-2.5 0-4-1.2-5.5-3.5L3.5 13a1.5 1.5 0 0 1 2.5-1.5L8 14"/>',
  scale:'<path d="M12 4v16M7 20h10M5 7h14"/><path d="m5 7-2.5 6a2.5 2.5 0 0 0 5 0zM19 7l-2.5 6a2.5 2.5 0 0 0 5 0z"/>',
  eye:'<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  bot:'<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4.5V8M9.5 13h.01M14.5 13h.01M9.5 16h5"/><circle cx="12" cy="4" r=".8"/>',
  dot:'<circle cx="12" cy="12" r="4.5"/>',
  hourglass:'<path d="M6.5 3.5h11M6.5 20.5h11M7.5 3.5c0 5 9 5 9 8.5s-9 3.5-9 8.5M16.5 3.5c0 5-9 5-9 8.5s9 3.5 9 8.5"/>',
  trash:'<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/>',
  game:'<rect x="3" y="7.5" width="18" height="10" rx="5"/><path d="M7.5 11v3M6 12.5h3M15.5 12h.01M17.5 14h.01"/>',
  gear:'<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  link:'<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  flame:'<path d="M12 21c3.6 0 6-2.5 6-6 0-4-3-6-4-10-2.5 2-3 4.5-3 6-1-.5-2-1.5-2-3-2 2-3 4.5-3 7 0 3.5 2.4 6 6 6z"/>',
  alarm:'<circle cx="12" cy="13" r="7"/><path d="M12 9.5V13l2 1.5M4 5l3-2M20 5l-3-2"/>',
  telescope:'<path d="m3.5 13 13-6 2 4.5-13 6zM16.5 7l2.5-1 2 4.5-2.5 1M11 15l-2 5.5M12 15l2 5.5"/>',
  candy:'<circle cx="12" cy="12" r="4.5"/><path d="M8.5 9 4 7l1 5M15.5 15l4.5 2-1-5"/>',
  save:'<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  megaphone:'<path d="M4 10v4h3l9 4.5v-13L7 10z"/><path d="M7 14l1.5 5h2.5l-1-4.5M19 9.5v5"/>',
  book:'<path d="M4 5.5c2.5-1 5.5-1 8 .5v13c-2.5-1.5-5.5-1.5-8-.5zM20 5.5c-2.5-1-5.5-1-8 .5v13c2.5-1.5 5.5-1.5 8-.5z"/>',
  film:'<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M7.5 5v14M16.5 5v14M3.5 9.5h4M3.5 14.5h4M16.5 9.5h4M16.5 14.5h4"/>',
  compass:'<circle cx="12" cy="12" r="8.5"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  calc:'<rect x="5.5" y="3.5" width="13" height="17" rx="2"/><path d="M8.5 7h7M9 12h.01M12 12h.01M15 12h.01M9 15.5h.01M12 15.5h.01M15 15.5h.01"/>',
  laptop:'<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M3 18.5h18"/>',
  key:'<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2"/>',
  pencil:'<path d="m14.5 5.5 4 4L9 19H5v-4z"/><path d="m12.5 7.5 4 4"/>',
  flag:'<path d="M5.5 21V4M5.5 4.5h12l-2.5 4 2.5 4h-12"/>',
  file:'<path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4h4"/>',
  ruler:'<path d="m3.5 16 12.5-12.5 4.5 4.5L8 20.5z"/><path d="m7 12.5 2 2M10 9.5l2 2M13 6.5l2 2"/>',
  tool:'<path d="M14.5 6.5a4 4 0 0 0 5 5l-9 9a2.1 2.1 0 0 1-3-3z"/><path d="M14.5 6.5 17 4l3 3-2.5 2.5"/>',
  cone:'<path d="M9.5 4h5L19 20H5z"/><path d="M7.5 12.5h9M6.5 16.5h11M3 20.5h18"/>',
  muscle:'<path d="M5 16c2-6 4-9 7-10l1.5 2-2 1.5 1 2.5c2-1 5-1 6.5 1.5 1.5 2.5 0 5.5-4 5.5H8.5"/>',
  search:'<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  monitor:'<rect x="3.5" y="4.5" width="17" height="11.5" rx="1.5"/><path d="M9 20h6M12 16v4"/>',
  image:'<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="9.5" r="1.6"/><path d="m4 17.5 5-5 4 4 2.5-2.5 4.5 4.5"/>',
  headphones:'<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3.5" y="14" width="4" height="6" rx="1.5"/><rect x="16.5" y="14" width="4" height="6" rx="1.5"/>',
  wave:'<path d="M3 12c2-3 4-3 6 0s4 3 6 0 4-3 6 0"/>',
  spy:'<path d="M3 11h18M6 11l1.5-5h9L18 11"/><circle cx="8" cy="16" r="2.5"/><circle cx="16" cy="16" r="2.5"/><path d="M10.5 16h3"/>',
  block:'<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
  upload:'<path d="M12 16V4M7 9l5-5 5 5M4.5 16v4h15v-4"/>',
  download:'<path d="M12 4v12M7 11l5 5 5-5M4.5 16v4h15v-4"/>',
  satellite:'<path d="M5 19a9 9 0 0 1 0-12.7M8 16a5 5 0 0 1 0-7"/><circle cx="12" cy="12.5" r="1.5"/><path d="M12 14v6"/>',
  plug:'<path d="M9 3.5v5M15 3.5v5M6.5 8.5h11v3a5.5 5.5 0 0 1-11 0zM12 17v3.5"/>',
  layers:'<path d="m12 4 8.5 4.5L12 13 3.5 8.5z"/><path d="m3.5 12.5 8.5 4.5 8.5-4.5M3.5 16.5 12 21l8.5-4.5"/>',
  repeat:'<path d="M4 11V9a3 3 0 0 1 3-3h12l-3-3M20 13v2a3 3 0 0 1-3 3H5l3 3"/>',
  scroll:'<path d="M7 4h11a2 2 0 0 1 0 4H9v10a2.5 2.5 0 0 1-5 0V7a3 3 0 0 1 3-3z"/><path d="M12 12h5M12 15.5h5"/>',
  calendar:'<rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  type:'<path d="M5 6.5V5h14v1.5M12 5v14M9 19h6"/>',
  pushpin:'<path d="M9 4h6l-1 5 3.5 3.5h-11L10 9z"/><path d="M12 12.5V20"/>',
  ufo:'<ellipse cx="12" cy="13" rx="9" ry="3.5"/><path d="M7.5 11a4.5 4.5 0 0 1 9 0M8 18.5l-1 2M16 18.5l1 2M12 17v3"/>',
  users:'<circle cx="9" cy="8.5" r="3.3"/><path d="M3 19.5c.8-3.2 3.1-4.8 6-4.8s5.2 1.6 6 4.8"/><circle cx="16.5" cy="9" r="2.6"/><path d="M16.5 14.5c2.3 0 4 1.3 4.5 4"/>',
  user:'<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-3.6 4-5.3 7.5-5.3s6.3 1.7 7.5 5.3"/>',
  building:'<path d="M5 20.5V7l7-3.5L19 7v13.5M3 20.5h18M9 10h.01M12 10h.01M15 10h.01M9 13.5h.01M12 13.5h.01M15 13.5h.01M10.5 20.5v-3.5h3v3.5"/>',
  cloud:'<path d="M7 18.5a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 10a4.3 4.3 0 0 1-.5 8.5z"/>',
  rain:'<path d="M7 15a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 6.5 4.3 4.3 0 0 1 17.5 15z"/><path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5"/>',
  snow:'<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="m9.5 4.5 2.5 2 2.5-2M9.5 19.5l2.5-2 2.5 2"/>',
  storm:'<path d="M7 14a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 5.5 4.3 4.3 0 0 1 17.5 14"/><path d="m12.5 12-2.5 4.5h4L11.5 21"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon:'<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>',
  leaf:'<path d="M5 19c0-8 5-13.5 14.5-14-.5 9.5-6 14.5-14 14.5z"/><path d="M5 19 13 11"/>',
  puzzle:'<path d="M5 8.5h3.5a2 2 0 1 1 4 0H16V12a2 2 0 1 1 0 4v3.5H5z"/>',
  flask:'<path d="M9.5 3.5h5M10.5 3.5v6L5 19a1.5 1.5 0 0 0 1.3 2h11.4A1.5 1.5 0 0 0 19 19l-5.5-9.5v-6"/><path d="M7.5 15h9"/>',
  code:'<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
  folder:'<path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z"/>',
  siren:'<path d="M6.5 18v-5.5a5.5 5.5 0 0 1 11 0V18M4.5 18h15v2.5h-15zM12 3v2M4.5 6.5l1.5 1M19.5 6.5l-1.5 1"/>',
  cup:'<path d="M5 8.5h11v6a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 14.5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5v2.5M11 3.5v2.5"/>',
  camera:'<path d="M4 8.5h3.5L9 6h6l1.5 2.5H20v10.5H4z"/><circle cx="12" cy="13.5" r="3.3"/>',
  microscope:'<path d="M9 4h4l-1 7h-2zM6 20.5h12M8.5 17h7M12 11v2a4 4 0 0 0 6 3.5"/>',
  grad:'<path d="M12 5 2.5 9.5 12 14l9.5-4.5z"/><path d="M6.5 11.5V16c1.5 1.5 3.5 2 5.5 2s4-.5 5.5-2v-4.5M21.5 9.5V15"/>',
  help:'<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 0 1 4.8.8c0 1.7-2.4 2.2-2.4 3.7M12 16.8v.1"/>',
  broom:'<path d="M15 3.5 11 11M6.5 12.5l6 3-1.5 5.5c-3.5-.5-6-2.5-7.5-5.5z"/><path d="m11 11 3 1.5"/>',
  dice:'<rect x="4.5" y="4.5" width="15" height="15" rx="3"/><path d="M9 9h.01M15 9h.01M12 12h.01M9 15h.01M15 15h.01"/>',
  clip:'<path d="m19 11.5-7.5 7.5a4.5 4.5 0 0 1-6.4-6.4L13 4.7a3 3 0 0 1 4.3 4.3l-7.6 7.6a1.5 1.5 0 0 1-2.1-2.1l7-7"/>',
  shuffle:'<path d="M3.5 7h3c4 0 6 10 10 10h4M3.5 17h3c1.5 0 2.7-1.4 3.7-3.2M13.8 10.2C14.8 8.4 16 7 17.5 7h3M18 4.5 20.5 7 18 9.5M18 14.5l2.5 2.5-2.5 2.5"/>',
  bell:'<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  infinity:'<path d="M7 9a3 3 0 1 0 0 6c3 0 7-6 10-6a3 3 0 1 1 0 6c-3 0-7-6-10-6z"/>',
  phone:'<path d="M6 3.5h3l1.5 4.5-2 1.5a11 11 0 0 0 6 6l1.5-2 4.5 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4 5.5a2 2 0 0 1 2-2z"/>',
  mail:'<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m4 7 8 6 8-6"/>',
  inbox:'<path d="M4 13.5 6.5 5h11l2.5 8.5V19H4z"/><path d="M4 13.5h4.5l1 2h5l1-2H20"/>',
  face:'<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  heart:'<path d="M12 19.5s-7.5-4.4-7.5-10A4 4 0 0 1 12 7a4 4 0 0 1 7.5 2.5c0 5.6-7.5 10-7.5 10z"/>',
  thumb:'<path d="M7.5 10.5v9h-3v-9zM7.5 10.5 11 4c1.5 0 2.5 1 2.2 2.6L12.7 9.5H18a2 2 0 0 1 2 2.3l-1 6A2 2 0 0 1 17 19.5H7.5"/>',
  music:'<path d="M9 17.5V5.5l10-2v12"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
  medal:'<path d="m8 3.5 4 6 4-6M6 3.5h4M14 3.5h4"/><circle cx="12" cy="15" r="5.5"/><path d="M12 12.5v5"/>',
  home:'<path d="M4 11 12 4.5l8 6.5v9H4z"/><path d="M10 20v-5.5h4V20"/>',
  car:'<path d="M5 16.5V12l2-5h10l2 5v4.5M3.5 16.5h17M5 12h14"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/>',
  food:'<path d="M7 3.5v7M5 3.5v4a2 2 0 0 0 4 0v-4M7 10.5v10M16.5 3.5c-2 1-3 4-3 7h3v10"/>',
  keyboard:'<rect x="3" y="6.5" width="18" height="11" rx="2"/><path d="M6.5 10h.01M9.5 10h.01M12.5 10h.01M15.5 10h.01M8 14h8"/>',
  menu:'<path d="M4 7h16M4 12h16M4 17h16"/>',
  square:'<rect x="6" y="6" width="12" height="12" rx="2"/>',
  circle:'<circle cx="12" cy="12" r="7.5"/>',
  undo:'<path d="M9 7 4.5 11.5 9 16"/><path d="M5 11.5h9a5.5 5.5 0 0 1 0 11h-2"/>',
  swap:'<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  sign:'<path d="M6 15.5c2-3.5 4-1 5.5 0s3.5 1.5 6.5-2M4 19.5h16"/>',
  drop:'<path d="M12 3.5s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  wifi:'<path d="M4 10a12 12 0 0 1 16 0M7 13.5a7.5 7.5 0 0 1 10 0M10 17a3 3 0 0 1 4 0"/><circle cx="12" cy="19.5" r=".6"/>',
  box:'<path d="m12 3.5 8 4v9l-8 4-8-4v-9z"/><path d="m4 7.5 8 4 8-4M12 11.5v9"/>',
  map:'<path d="M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2z"/><path d="M9 4.5v13M15 6.5v13"/>',
  sliders:'<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  thermo:'<path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a3.5 3.5 0 1 1-4 0z"/>',
  ticket:'<path d="M3.5 8.5V6h17v2.5a2 2 0 0 0 0 4V18h-17v-5.5a2 2 0 0 0 0-4z"/><path d="M14 6v12"/>',
  magnet:'<path d="M5 4.5v7a7 7 0 0 0 14 0v-7h-4v7a3 3 0 0 1-6 0v-7z"/><path d="M5 8h4M15 8h4"/>',
  bug:'<rect x="7.5" y="8" width="9" height="12" rx="4.5"/><path d="M9 8a3 3 0 0 1 6 0M3.5 13h4M16.5 13h4M5 8.5l2.5 2M19 8.5l-2.5 2M5 18.5 7.5 16M19 18.5 16.5 16"/>',
  chess:'<path d="M8 20.5h8M9 17.5h6l-1-6h-4zM10 11.5 8.5 7h7L14 11.5M12 3.5V7M10.5 5h3"/>',
  cards:'<rect x="3" y="7" width="13" height="14" rx="2"/><path d="M7 7V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-2"/><path d="M7 12h5M7 15.5h5"/>',
  door:'<path d="M5 21V4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v17"/><path d="M3 21h18"/><path d="M13 12h.01"/>',
  lifebuoy:'<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.5"/><path d="m6 6 3.5 3.5M18 6l-3.5 3.5M6 18l3.5-3.5M18 18l-3.5-3.5"/>',
  belloff:'<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/><path d="M4 4l16 16"/>',
  thread:'<circle cx="7" cy="7" r="3.5"/><path d="M7 10.5V17a4 4 0 0 0 4 4h7"/><path d="M15 18l3 3-3 3"/>',
  mirror:'<rect x="6" y="3.5" width="12" height="15" rx="6"/><path d="M12 18.5V21M9 21h6M9.5 8l3 3M9.5 12l5-5"/>',
  stairs:'<path d="M3 20h4.5v-4H12v-4h4.5V8H21"/>',
  tag:'<path d="M3.5 12.5v-9h9l8 8-9 9z"/><circle cx="8" cy="8" r="1.4"/>',
  offline:'<path d="M5 10a10 10 0 0 1 14 0M8 13.5a6 6 0 0 1 8 0"/><path d="M12 17.5h.01M4 4l16 16"/>',
  currency:'<path d="M4 7h13l-3-3M20 17H7l3 3"/>',
  fullscreen:'<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  recycle:'<path d="M7 19a5 5 0 0 1-4.5-7L6 6.5M17 5a5 5 0 0 1 4.5 7L18 17.5"/><path d="M6 3v3.5h3.5M18 21v-3.5h-3.5"/>',
  asterisk:'<path d="M12 3.5v17M4.5 7.5l15 9M19.5 7.5l-15 9"/>',
  a11y:'<circle cx="13" cy="4.5" r="1.8"/><path d="M13 8v5h5l2.5 5M13 10.5H8.5M13 13l-2.5 4.5a4.5 4.5 0 1 0 6 3"/>',
  fox:'<path d="M5 4l4 3h6l4-3-1 7a6 6 0 0 1-12 0z"/><path d="M9 13.5h.01M15 13.5h.01M12 17v.01"/>',
  duck:'<path d="M4 15c3 3 9 3.5 13 .5l3.5-1-2-2.5A5 5 0 0 0 13 7.5c.5-2-1-4-3-4-1.5 0-2.5 1-2.5 2.5L5 8l2.5 1.5C6 11 4.5 12.5 4 15z"/><path d="M9.5 7h.01"/>',
  apple:'<path d="M12 8c-1-2.5.5-4.5 3-5 0 2.5-1.2 4.2-3 5z"/><path d="M12 8.5C10 6.5 5.5 7 4.8 11c-.6 3.8 2.7 9.5 5.2 9.5 1 0 1.2-.5 2-.5s1 .5 2 .5c2.5 0 5.8-5.7 5.2-9.5C18.5 7 14 6.5 12 8.5z"/>',
  shoe:'<path d="M3 16.5V8l4 2.5L12 8l9 4.5v4z"/><path d="M3 20h18"/>',
  dumbbell:'<path d="M7 8v8M4.5 10v4M17 8v8M19.5 10v4M7 12h10"/>',
  tooth:'<path d="M7.5 4C5 4 3.5 6 4 8.5c.4 2 1 3 1.3 5 .2 2 .5 6.5 2 6.5 1.3 0 1.2-3.5 2.2-5 .5-.8 1-1.2 2.5-1.2s2 .4 2.5 1.2c1 1.5.9 5 2.2 5 1.5 0 1.8-4.5 2-6.5.3-2 .9-3 1.3-5C20.5 6 19 4 16.5 4c-1.8 0-2.6 1-4.5 1S9.3 4 7.5 4z"/>',
  paw:'<circle cx="6" cy="10" r="1.8"/><circle cx="10" cy="6.5" r="1.9"/><circle cx="14.5" cy="6.5" r="1.9"/><circle cx="18" cy="10" r="1.8"/><path d="M12 12c3 0 5.5 2.4 5.5 5 0 1.8-1.4 3-3.2 3-1 0-1.4-.4-2.3-.4s-1.3.4-2.3.4C7.9 20 6.5 18.8 6.5 17c0-2.6 2.5-5 5.5-5z"/>',
  sofa:'<path d="M6 11V8a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v3"/><path d="M4 13a2 2 0 0 1 4 0v1h8v-1a2 2 0 0 1 4 0v4H4z"/><path d="M6 20v-3M18 20v-3"/>',
  cupcake:'<path d="M6 12h12l-1.5 8h-9z"/><path d="M5 12a3.5 3.5 0 0 1 3-5.5A4.5 4.5 0 0 1 12 4a4.5 4.5 0 0 1 4 2.5A3.5 3.5 0 0 1 19 12"/>',
  ring:'<circle cx="12" cy="15" r="5.5"/><path d="M9 6.5 12 3l3 3.5L12 10z"/>',
  mountain:'<path d="M3 19 9 8l4 6 2.5-3.5L21 19z"/><circle cx="17.5" cy="5.5" r="1.8"/>',
  briefcase:'<rect x="3.5" y="8" width="17" height="11" rx="2"/><path d="M9 8V6a3 3 0 0 1 3-3h0a3 3 0 0 1 3 3v2M3.5 13h17"/>',
  ball:'<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M3.5 12h17M6 6c3 3 9 3 12 0M6 18c3-3 9-3 12 0"/>',
  rainbow:'<path d="M4 19a8 8 0 0 1 16 0M7.5 19a4.5 4.5 0 0 1 9 0"/><path d="M3 19h18"/>',
  web:'<circle cx="12" cy="12" r="3"/><path d="M12 3v6M12 15v6M3 12h6M15 12h6M5.5 5.5l4.2 4.2M14.3 14.3l4.2 4.2M18.5 5.5l-4.2 4.2M9.7 14.3l-4.2 4.2"/>',
  tree:'<path d="M12 3 7 10h3l-4 6h12l-4-6h3z"/><path d="M12 16v5"/>',
  zip:'<rect x="6" y="4" width="12" height="16" rx="2"/><path d="M12 4v6M9.5 13h5M9.5 16.5h5"/>',
  pill:'<rect x="4" y="9" width="16" height="7" rx="3.5" transform="rotate(-35 12 12.5)"/><path d="m9.5 9.5 5 5"/>',
  masks:'<path d="M4 5h9v6a4.5 4.5 0 0 1-9 0z"/><path d="M6.5 8.5h.01M10.5 8.5h.01M11 13h9v6a4.5 4.5 0 0 1-9 0z"/>',
  parking:'<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M10 17V7h3.5a3 3 0 0 1 0 6H10"/>',
  lion:'<circle cx="12" cy="12" r="5"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.5 1.5M18 6l-1.5 1.5M6 18l1.5-1.5M18 18l-1.5-1.5M10 11.5h.01M14 11.5h.01"/>',
  laundry:'<path d="M5 9h14l-1.5 11h-11z"/><path d="M5 9c2-2.5 4-2.5 7 0s5 2.5 7 0M9 13v4M12 13v4M15 13v4"/>',
  shower:'<path d="M5 21V6a3 3 0 0 1 3-3h4"/><path d="M8 8h9l-1.5 3h-6z"/><path d="M9 14.5v.01M12.5 14.5v.01M16 14.5v.01M9 17.5v.01M12.5 17.5v.01M16 17.5v.01"/>',
  wc:'<circle cx="8" cy="5" r="2"/><path d="M8 8v5M5.5 10.5h5M6 21l1-8M10 21l-1-8"/><path d="M16 3.5h.01M16 8l-1.5 5h3L19 21M14.5 13 13 21"/>',
  slide:'<path d="M5 21V6M5 10h4M5 14h4M9 6c0 6 4 6 7 8 2 1.3 3 3 3 5H9"/>',
  teddy:'<circle cx="7" cy="6" r="2.2"/><circle cx="17" cy="6" r="2.2"/><circle cx="12" cy="10" r="4.5"/><path d="M7.5 14.5A5.5 5.5 0 0 0 12 21a5.5 5.5 0 0 0 4.5-6.5M10.5 9.5h.01M13.5 9.5h.01"/>',
};
const MAP = {};
const add = (name, list) => list.split(' ').forEach(e => { if (e) MAP[e] = name; });
add('check','✓ ✅ ✔ ☑'); add('x','✕ ✗ ❌ ✖ ⨯'); add('bolt','⚡'); add('sparkle','✨ 🌟 💫'); add('star4','✦ ◈ 💠 ✧'); add('star','★ ☆ ⭐ 🌠');
add('right','→ ➜ ➤ ➡ ➔ ↳ ⇒'); add('left','← ⬅ ◀'); add('up','↑ ⬆ ▲ ▴'); add('down','↓ ⬇ ▼'); add('upright','↗ ↖ ↙ ↘'); add('chevdown','▾'); add('play','▶ ⏵'); add('stop','⏹ ■ ▪ ⏸');
add('warn','⚠ 🚧'); add('lock','🔒 🔐 🔏'); add('globe','🌐 🌍 🌎 🌏'); add('trophy','🏆 🥇 🥈 🥉 🏅'); add('shield','🛡'); add('gem','💎'); add('brain','🧠'); add('target','🎯 ◎'); add('palette','🎨 🖌 🖍');
add('clipboard','📋 🧾'); add('timer','⏱ ⏲ 🕘 🕒 ⌛ 🕐'); add('crown','👑 ♔'); add('bulb','💡'); add('chat','💬 🗨 🗣'); add('refresh','↻ 🔄 ↺ 🔃'); add('party','🎉 🎊 🥳 🪩');
add('note','📝 🗒 ✍'); add('mic','🎙 🎤'); add('pin','📍 🗺 🏖 🏨 🏛 🏥 🏦 🏫 🕍 🏧 ⛽ 🛒 💈 🛍'); add('chart','📊 📉'); add('trend','📈'); add('gift','🎁 🎀'); add('rocket','🚀 🛸');
add('speaker','🔊 🔉 📢 📯'); add('mute','🔇'); add('hand','🤝 👋 🫡 ✋'); add('scale','⚖'); add('eye','👁 👀'); add('bot','🤖 👾'); add('dot','🟢 🔴 ⚫ ⚪ 🟣 🟧 🔷 🔘 ● ○ ◌ 🔳 ▣ ◧ ▭ ◆');
add('hourglass','⏳'); add('trash','🗑'); add('game','🎮 🕹 🎰'); add('gear','⚙ 🛠 🔧 🔨'); add('link','🔗'); add('flame','🔥 💥'); add('alarm','⏰'); add('telescope','🔭'); add('candy','🍬 🍭');
add('save','💾'); add('megaphone','📣'); add('book','📚 📖 📘 📕 📑 📒'); add('film','🎬 🎥 📽 📺'); add('compass','🧭'); add('calc','🧮 ➗ 🔢'); add('laptop','💻 🖥 🪟'); add('key','🔑 🗝');
add('pencil','✏ ✎ 🖊'); add('flag','🚩 🏁 🏳 ⚑'); add('file','📄 📃 📜 🗂 🗄 📂 📁'); add('ruler','📐 📏'); add('tool','🛠'); add('cone','🚧'); add('muscle','💪'); add('search','🔍 🔎 🕵');
add('monitor','🖥'); add('image','🖼 🌅 🌇 🌆'); add('headphones','🎧'); add('block','⛔ 🚫'); add('upload','📤'); add('download','📥 📩 ⤓'); add('satellite','📡 📶'); add('plug','🔌'); add('layers','🧩'); add('repeat','🔁 🔀');
add('calendar','🗓 📅 📆'); add('type','🔤'); add('pushpin','📌'); add('users','👥 🧑 👨'); add('user','👤'); add('building','🏗 🏠 🏡'); add('cloud','☁ 🌫 🌥 ⛅ 🌤 🌦'); add('rain','🌧 💧'); add('snow','❄ 🌨 🧊'); add('storm','⛈ 🌩');
add('sun','☀ 🌞'); add('moon','🌙 🌌 🪐'); add('leaf','🌱 🌿 🌳 🌸 💐'); add('puzzle','🧩'); add('flask','🧪 ⚗ 🧬'); add('code','🐍 🦀 🐹 🐙 ⌨'); add('folder','🗂'); add('siren','🚨'); add('cup','☕ 🍸 🍷');
add('camera','📸 📷'); add('microscope','🔬'); add('grad','🎓'); add('help','❓ ❔ 🤔'); add('broom','🧹'); add('dice','🎲'); add('clip','📎 🖇'); add('shuffle','🔀 ⇄ ⇅ ↕'); add('bell','🔔 🛎'); add('infinity','♾ ∞');
add('phone','📞 ☎ 📱 📲'); add('mail','✉ 📧 📮'); add('inbox','📥'); add('face','😕 😏 🤯 😮 🙈 😄 😊 😬 😤 😎 😅 🤗 😍 😴 🙂 😂 ☺ 🤹 💃 🧘'); add('heart','💚 ❤ 💛 🤍 💜 🧡'); add('thumb','👍'); add('music','🎵 ♪ ♫ 🎹 🎺 🥁 🎛');
add('medal','🎖 🎟 🎫'); add('car','🚗 🚓 🚲 🚢 🚁 🚶'); add('food','🍽 🍔 🍦 🥐 🍕 🍳'); add('keyboard','⌨ 🖱'); add('menu','☰'); add('undo','↩ ↶ ↵'); add('swap','⇄'); add('plus','➕ ＋'); add('drop','💧'); add('box','📦'); add('map','🗺');
add('sliders','🎛'); add('thermo','🌡'); add('ticket','🎟 🎫'); add('magnet','🧲'); add('bug','🐛'); add('wave','🌊 💨 🌀'); add('spy','🕵');
add('cards','🃏 🂠'); add('door','🚪'); add('lifebuoy','🆘'); add('building','🏢'); add('belloff','🔕');
add('thread','🧵'); add('teddy','🧸'); add('camera','📹'); add('mirror','🪞'); add('stairs','🪜');
add('tag','🏷'); add('offline','📴'); add('currency','💱'); add('fullscreen','⛶'); add('recycle','♻');
add('asterisk','✺'); add('a11y','♿'); add('chess','♚ ♛ ♜ ♝ ♞ ♟ ♔ ♕ ♖ ♗ ♘ ♙');
add('fox','🦊'); add('duck','🦆'); add('apple','🍎'); add('shoe','👟'); add('dumbbell','🏋');
add('tooth','🦷'); add('paw','🐾'); add('sofa','🛋'); add('cupcake','🧁'); add('ring','💍');
add('mountain','🏔'); add('briefcase','💼'); add('ball','🏀 ⚽'); add('rainbow','🌈'); add('web','🕸');
add('tree','🌲'); add('zip','🗜'); add('pill','💊'); add('masks','🎭'); add('parking','🅿');
add('lion','🦁'); add('laundry','🧺'); add('shower','🚿'); add('wc','🚻'); add('slide','🛝');
add('dot','🔵 🟡 ⚪ 🟠 🟤'); add('face','😀 🥰 😱 🙏 👏 💯 🐸'); add('car','🏎');
const ALL = Object.keys(MAP).sort((a, b) => b.length - a.length).map(s => s.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'));
const RX = new RegExp('[\\u{1F1E6}-\\u{1F1FF}]{2}|(' + ALL.join('|') + ')\\uFE0F?|[\\u{1F000}-\\u{1F2FF}\\u{1F300}-\\u{1FAFF}]\\uFE0F?', 'gu');
const ANY = /[\u{1F000}-\u{1FAFF}]|[\u2600-\u27BF]|[\u2190-\u21FF\u2B00-\u2BFF\u25A0-\u25FF\u23E9-\u23FF]/u;
const svg = (name) => '<svg class="rdi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || P.dot) + '</svg>';
window.rd41Icon = svg;
const SKIP = 'script,style,textarea,input,select,option,code,pre,svg,[contenteditable=""],[contenteditable=true],.rd-keep-emoji,.lru-emoji,.lru-fox,.ent-sticker-grid,.ent-emojibar,.msg.bot .bubble,.msg.bot .content,.msg.user .content,.msg.user .bubble,.chess-board,[class*=chess-sq],[class*=chessboard],.lz-chess,.board';
function nameFor(ch){ const c = ch.replace(/\uFE0F/g, ''); if (/[\u{1F1E6}-\u{1F1FF}]/u.test(c)) return P.flag ? 'flag' : (P.globe ? 'globe' : 'sparkle'); return MAP[c] || (/[\u{1F000}-\u{1FAFF}]/u.test(c) ? (P.cards && /\u{1F0CF}|\u{1F3B4}/u.test(c) ? 'cards' : 'sparkle') : null); }
function swapText(node){
  const t = node.nodeValue; if (!t || !ANY.test(t)) return;
  const p = node.parentElement; if (!p || p.closest(SKIP)) return;
  RX.lastIndex = 0; if (!RX.test(t)) return; RX.lastIndex = 0;
  const frag = document.createDocumentFragment(); let last = 0, m, changed = false;
  while ((m = RX.exec(t))){
    const nm = nameFor(m[0]); if (!nm) continue;
    if (m.index > last) frag.appendChild(document.createTextNode(t.slice(last, m.index)));
    const s = document.createElement('span'); s.className = 'rdi-w'; s.innerHTML = svg(nm); frag.appendChild(s);
    last = m.index + m[0].length; changed = true;
  }
  if (!changed) return;
  if (last < t.length) frag.appendChild(document.createTextNode(t.slice(last)));
  node.replaceWith(frag);
}
function stripAttr(el){
  for (const a of ['placeholder', 'title', 'aria-label']){ const v = el.getAttribute && el.getAttribute(a); if (v && ANY.test(v)){ RX.lastIndex = 0; const c = v.replace(RX, '').replace(/[\u2600-\u27BF\u2190-\u21FF]\uFE0F?/gu, '').replace(/\s{2,}/g, ' ').trim(); if (c !== v) el.setAttribute(a, c); } }
  if (el.tagName === 'OPTION' && ANY.test(el.textContent)){ RX.lastIndex = 0; el.textContent = el.textContent.replace(RX, '').trim(); }
}
function walk(root){
  if (!root) return;
  if (root.nodeType === 3){ swapText(root); return; }
  if (root.nodeType !== 1 || root.closest && root.closest('script,style,svg')) return;
  stripAttr(root); root.querySelectorAll('[placeholder],[title],[aria-label],option').forEach(stripAttr);
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null); const list = []; let n;
  while ((n = tw.nextNode())) if (ANY.test(n.nodeValue)) list.push(n);
  list.forEach(swapText);
}
let queue = new Set(), timer = 0;
function flush(){ timer = 0; const q = [...queue]; queue.clear(); q.forEach(n => { if (n.isConnected) walk(n); }); }
const mo = new MutationObserver(ms => { for (const m of ms){ if (m.type === 'characterData') queue.add(m.target); else m.addedNodes.forEach(n => queue.add(n)); } if (!timer) timer = setTimeout(flush, 60); });
function boot(){ walk(document.body); mo.observe(document.body, { childList: true, subtree: true, characterData: true }); }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
