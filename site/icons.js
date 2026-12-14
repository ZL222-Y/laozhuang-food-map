"use strict";
window.FoodIcons = (() => {
  const drawings = {
    share: '<path d="M12 15V3m-4.5 4.5L12 3l4.5 4.5M6.5 10H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-1.5"/>',
    link: '<path d="m9.8 14.2 4.4-4.4M11 6.2l1.6-1.6a4.9 4.9 0 1 1 6.8 6.8L17.8 13m-5.2 4.4-1.8 1.8a4.9 4.9 0 0 1-6.9-6.9l1.8-1.8"/>',
    arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M3 16v4h18v-4"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    x: '<path d="m6 6 12 12M18 6 6 18"/>',
    down: '<path d="m6.5 9 5.5 5.5L17.5 9"/>',
    map: '<path d="m3 5 5.8-2.2 6.3 2.4L21 3v16.2l-5.9 2-6.3-2.3L3 21Zm5.8-2.2v16m6.3-13.6v16"/>',
    bookmark: '<path d="M6.5 4.5c0-.8.6-1.5 1.4-1.5h8.2c.8 0 1.4.7 1.4 1.5V21L12 17.1 6.5 21Z"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M7.7 3v4m8.6-4v4M4 10h16m-12 4h2m3.7 0h2"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.1"/>',
    sliders: '<path d="M3 7h6m4 0h8M3 17h10m4 0h4"/><circle cx="11" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
    sort: '<path d="M4 6h15M4 12h11M4 18h7"/>',
    pin: '<path d="M19.2 9.8c0 5.6-7.2 11.3-7.2 11.3S4.8 15.4 4.8 9.8a7.2 7.2 0 1 1 14.4 0Z"/><circle cx="12" cy="9.5" r="2.4"/>',
    locate: '<circle cx="12" cy="12" r="6.7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
    home: '<path d="m3 11 9-8 9 8m-15-1v10h4v-5h4v5h4V10"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    frame: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
    expand: '<path d="M14 4h6v6m-6 0 6-6M10 20H4v-6m6 0-6 6"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.2M4 12h.2M4 18h.2"/>',
    dice: '<rect x="3.8" y="3.8" width="16.4" height="16.4" rx="4" transform="rotate(-9 12 12)"/><path d="M8.1 8.9h.01m7.8 6.2h.01M12 12h.01" stroke-width="2.8"/>',
    star: '<path d="m12 2.9 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.5l6.2-.9Z"/>',
    bowl: '<path d="M2.5 11.8h19c-1.1 5-4.7 8-9.5 8s-8.4-3-9.5-8Zm6 9.5h7M7.6 9c-.9-2.5 2.3-3.1 1.4-5.6m3.5 5.2c-.8-2.5 2.2-3.3 1.4-5.7"/>',
    noodles: '<path d="M2.6 12h18.8a9.7 9.7 0 0 1-18.8 0ZM8.5 21h7M7 10V7m3 3V6.5m3 3.5V6m-7.3.5 14-4.2M5 8l15.5-2.1"/>',
    pepper: '<path d="M5 20c6 .3 12-2.8 13.5-9.2.7-3-1.1-4.6-3.8-4.3-2 .1-2.9 1.5-3.9 4C9 15 6.5 17.2 3 19.1Zm9.2-13.3 4.1 2M16 6.2c-.2-2.7 1.2-3.7 2.7-4"/>',
    pot: '<path d="M3.3 11h17.4l-1.8 7.7c-.2.8-1 1.3-1.7 1.3H6.8c-.8 0-1.5-.5-1.7-1.3L3.3 11ZM1.6 12.8h2.2m16.4 0h2.2M5.3 8.2h13.4M9 5.7c-.6-1.4.8-1.8.4-3m4.3 3c-.5-1.5.9-1.8.5-3"/>',
    skewer: '<path d="m3 21 17-17"/><path d="m6.4 12.9 2.7-2.7 4.8 4.8-2.7 2.7zM11.2 8.1l2.6-2.6 4.9 4.8-2.7 2.7z"/>',
    dumpling: '<path d="M2.7 16c1.5-6.1 5.2-9.2 9.3-9.2s7.8 3.1 9.3 9.2c-2.7 2.9-15.9 2.9-18.6 0ZM6.7 10.5 8 14m4-7.1v6.2m5.4-2.6L16 14"/>',
    fish: '<path d="M2.5 12c4.9-6 10.8-7.3 16-.7l3-4v9.4l-3-4C13.2 19.2 7.2 18 2.5 12Z"/><path d="M7.8 11.1h.1"/>',
    cup: '<path d="M4 9h12.7v4.7a6.3 6.3 0 0 1-12.7 0Zm13 1h1.2a3 3 0 0 1 0 6H16M3 21h16M7.3 6c-.5-1.7 1.1-2 .5-3.6M12 6c-.6-1.5.9-2.1.4-3.5"/>',
    route: '<circle cx="5.5" cy="17.5" r="2.5"/><circle cx="18.5" cy="6.5" r="2.5"/><path d="M8 17.5h7.8a3 3 0 0 0 0-6h-7a2.5 2.5 0 0 1 0-5H16"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6.5V12l3.7 2.1"/>',
    note: '<path d="M5 4h14v16H5zM8.5 8h7m-7 4h7m-7 4h4"/>',
    sun: '<circle cx="12" cy="12" r="3.6"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2.1 2.1m9.8 9.8L19 19m0-14-2.1 2.1m-9.8 9.8L5 19"/>',
    moon: '<path d="M20.5 14.2A8.9 8.9 0 0 1 9.8 3.4 8.9 8.9 0 1 0 20.5 14.2Z"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
    layers: '<path d="m2 8 10-5 10 5-10 5Zm1 5 9 4.6 9-4.6m-18 5 9 4 9-4"/>',
    wallet: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3.6 6 16 3.5m5 7.2h-5v4h5"/>',
    cutlery: '<path d="M5 3v6.5c0 3.2 5 3.2 5 0V3M7.5 3v18M18 3c-2 1.4-3.5 4.6-3.5 9H18m0-9v18"/>'
  };
  function icon(name) {
    return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${drawings[name] || drawings.bowl}</svg>`;
  }
  function hydrate(root = document) {
    root.querySelectorAll("[data-icon]").forEach(element => { element.innerHTML = icon(element.dataset.icon); });
  }
  return { icon, hydrate };
})();
