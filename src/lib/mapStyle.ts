/** Map styles (OpenFreeMap). Shared by the map and the offline download, which saves both light and dark. */
export const styleUrl = (dark: boolean) => `https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'positron'}`;
export const STYLE_URLS = [styleUrl(false), styleUrl(true)];
