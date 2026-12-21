import { Redirect } from 'expo-router';

import { IS_TV } from '@/constants/tv';

/** The app opens on Today (the TV app on Shows). */
export default function Index() {
  return <Redirect href={IS_TV ? '/shows' : '/home'} />;
}
