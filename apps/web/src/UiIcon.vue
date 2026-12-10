<script setup lang="ts">
defineProps<{ name: string; size?: number }>();
const icons: Record<string, string> = {
  appearance: 'M20.8 11.5a8.8 8.8 0 1 0-8.8 8.8h1.1a1.7 1.7 0 0 0 1.2-2.9 1.4 1.4 0 0 1 1-2.4h2.1a3.4 3.4 0 0 0 3.4-3.5z M7.4 10.7h.1 M10.4 7h.1 M15.1 7.9h.1 M6.7 14.6h.1',
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  projects: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18',
  foundation: 'M12 3 3 7l9 4 9-4-9-4z M3 12l9 4 9-4 M3 17l9 4 9-4',
  bim: 'M12 3 3.5 7.6v8.8L12 21l8.5-4.6V7.6L12 3z M3.5 7.6 12 12l8.5-4.4 M12 12v9 M7.7 5.3l8.5 4.5',
  workflow: 'M6 3h8l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M14 3v5h5 M8 13l2 2 4-4 M8 18h6',
  construction: 'M3 16h18 M5 16v-3a7 7 0 0 1 4-6.3 M19 16v-3a7 7 0 0 0-4-6.3 M9 10V5h6v5 M4 16l-1 3h18l-1-3',
  materials: 'M4 8 7 4h10l3 4v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z M4 8h16 M9 12h6',
  procurement: 'M4 4h16v16H4z M7 8h10 M7 12h10 M7 16h6',
  mobile: 'M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M10 6h4 M11 18h2',
  system: 'M10 3h4l.6 2.5 2 .9 2.3-1.1 2 3.5-1.8 1.8.2 2.8 1.6 1.7-2 3.5-2.4-1-1.9.9L14 21h-4l-.6-2.5-2-.9-2.3 1.1-2-3.5 1.8-1.8-.2-2.8L3.1 8.9l2-3.5 2.4 1 1.9-.9L10 3z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  brand: 'M3.5 20V9l6-5 5 3v13 M9.5 4v16 M14.5 11l6-3v12 M3.5 20h17 M6.5 11v2m0 2v2 M12 9v2m0 2v2 M17.5 12v2m0 2v2',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  upRight: 'M6 18 18 6 M8 6h10v10',
  chevron: 'm9 6 6 6-6 6',
  switch: 'M4 8h16m-4-4 4 4-4 4 M20 16H4m4-4-4 4 4 4',
  down: 'm6 9 6 6 6-6',
  search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0z M14.5 14.5 20 20',
  menu: 'M4 6h16M4 12h16M4 18h16',
  panel: 'M4 4h16v16H4z M9 4v16 M13 9l-2 3 2 3',
  close: 'm6 6 12 12 M18 6 6 18',
  guide: 'M10 9a2.1 2.1 0 1 1 3.8 1.2c-.8.9-1.8 1.3-1.8 2.8 M12 17h.01 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  check: 'm5 12 4 4L19 6',
  zone: 'M3 5h18v14H3z M3 12h18 M12 5v14',
  pulse: 'M3 12h4l3-6 3 12 3-6h5',
  link: 'M10 13.5l4-4 M8.3 15.8l-1 1a3 3 0 0 1-4.2-4.2l3.4-3.4a3 3 0 0 1 4.2 0 M15.7 8.2l1-1a3 3 0 0 1 4.2 4.2l-3.4 3.4a3 3 0 0 1-4.2 0',
  upload: 'M12 15V3m-4 4 4-4 4 4 M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  eye: 'M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6S2.5 12 2.5 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M12 7v5l3 2',
  refresh: 'M20 7v5h-5 M20 12a8 8 0 1 0-2.2 5.5',
  alert: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M12 7.5v5 M12 16.5h.01',
  flow: 'M9 3h6v5H9z M3 16h6v5H3z M15 16h6v5h-6z M12 8v4m-6 4v-4h12v4',
};
</script>

<template>
  <svg :width="size ?? 20" :height="size ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path :d="icons[name] ?? icons.chevron" />
  </svg>
</template>

