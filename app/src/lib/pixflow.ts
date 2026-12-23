import { Linking } from 'react-native';

/** Opens a YouTube link in Pixflow, 128bit's own YouTube app, or wherever such links open when Pixflow isn't installed. */
export async function openInPixflow(url: string): Promise<void> {
  try {
    await Linking.openURL(`pixflow://open?url=${encodeURIComponent(url)}`);
  } catch {
    await Linking.openURL(url).catch(() => {});
  }
}

export const trailerUrl = (youtubeKey: string) => `https://www.youtube.com/watch?v=${encodeURIComponent(youtubeKey)}`;

export const soundtrackUrl = (title: string) =>
  `https://www.youtube.com/results?search_query=${encodeURIComponent(`${title} soundtrack`)}`;
