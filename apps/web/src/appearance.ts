import { computed, ref, watchEffect } from 'vue';

export const themes = [
  { id:'platform', name:'工程标准蓝', layout:'sidebar', hint:'左侧树形菜单，右侧台账', colors:['#17478d','#edf3fb','#dce8f7'] },
  { id:'blueprint', name:'蓝图宽屏', layout:'top', hint:'双层顶部导航，全宽工作区', colors:['#155abe','#eff6ff','#d8eaff'] },
  { id:'navy', name:'深海双栏', layout:'split', hint:'模块图标与子功能分栏', colors:['#254f87','#e7f0fb','#112f56'] },
  { id:'ice', name:'冰蓝工作台', layout:'right', hint:'右侧导航，左侧卡片工作区', colors:['#17659b','#edf7fc','#dff1fa'] },
] as const;

type Appearance = { theme: typeof themes[number]['id']; density:'comfortable'|'compact'; accent:string; logo:string };
const defaults: Appearance = { theme:'platform', density:'comfortable', accent:'', logo:'' };
const storageKey = 'curtain-appearance-v1';
const previousThemes: Record<string, Appearance['theme']> = { engineering:'blueprint', graphite:'navy', iris:'ice' };
const hex = /^#[\da-f]{6}$/i;

function readSettings(): Appearance {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}') as Partial<Appearance>;
    return {
      theme: themes.find(item => item.id === saved.theme)?.id ?? previousThemes[String(saved.theme)] ?? defaults.theme,
      density: saved.density === 'compact' ? 'compact' : 'comfortable',
      accent: saved.accent && hex.test(saved.accent) ? saved.accent : '',
      logo: saved.logo && saved.logo.length < 500000 && /^data:image\/(png|webp);base64,[a-z\d+/=]+$/i.test(saved.logo) ? saved.logo : '',
    };
  } catch {
    return { ...defaults };
  }
}

const defaultBrandMark = import.meta.env.BASE_URL+'brand/jiankeyuan-mark.png';
export const defaultBrandLockup = import.meta.env.BASE_URL+'brand/jiankeyuan-lockup.png';
export const appearance = ref<Appearance>(readSettings());
export const brandMark = computed(() => appearance.value.logo || defaultBrandMark);
export const activeTheme = computed(() => themes.find(theme => theme.id === appearance.value.theme) ?? themes[0]);
export const appearanceStorageError = ref(false);
export function resetAppearance() { appearance.value = { ...defaults }; }

function accessibleAccent(hexColor: string) {
  const channels = [1,3,5].map(index => parseInt(hexColor.slice(index,index+2),16));
  const luminance = (rgb: number[]) => rgb.map(value => value/255)
    .map(value => value <= .04045 ? value/12.92 : ((value+.055)/1.055)**2.4)
    .reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0);
  let rgb = channels;
  while (luminance(rgb) > .15) rgb = rgb.map(value => Math.floor(value*.92));
  return '#' + rgb.map(value=>value.toString(16).padStart(2,'0')).join('');
}

watchEffect(() => {
  const settings = appearance.value;
  const root = document.documentElement;
  const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (favicon) favicon.href = brandMark.value;
  root.dataset.theme = settings.theme;
  root.dataset.density = settings.density;
  root.dataset.layout = activeTheme.value.layout;
  root.toggleAttribute('data-brand-accent',Boolean(settings.accent));
  if (settings.accent) root.style.setProperty('--appearance-accent',accessibleAccent(settings.accent));
  else root.style.removeProperty('--appearance-accent');
  try {
    localStorage.setItem(storageKey, JSON.stringify(settings));
    appearanceStorageError.value = false;
  } catch {
    appearanceStorageError.value = true;
  }
});
