import { useState } from 'react';
import type { Launch } from './engine/GameSession';
import { GameScreen } from './ui/screens/GameScreen';
import { LoadGameScreen } from './ui/screens/LoadGameScreen';
import { MainMenu } from './ui/screens/MainMenu';
import { MapLibraryScreen } from './ui/screens/MapLibraryScreen';
import { NewGameScreen } from './ui/screens/NewGameScreen';
import { SettingsScreen } from './ui/screens/SettingsScreen';

export type Screen =
  | { name: 'menu' } | { name: 'new' } | { name: 'load' } | { name: 'library' } | { name: 'settings' }
  | { name: 'game'; launch: Launch; key: number };

export function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'menu' });
  const go = (s: Screen) => setScreen(s);
  const launch = (l: Launch) => setScreen({ name: 'game', launch: l, key: Date.now() });
  switch (screen.name) {
    case 'menu': return <MainMenu go={go} />;
    case 'new': return <NewGameScreen back={() => go({ name: 'menu' })} start={launch} />;
    case 'load': return <LoadGameScreen back={() => go({ name: 'menu' })} load={launch} />;
    case 'library': return <MapLibraryScreen back={() => go({ name: 'menu' })} />;
    case 'settings': return <SettingsScreen back={() => go({ name: 'menu' })} />;
    case 'game':
      return <GameScreen key={screen.key} launch={screen.launch} exit={() => go({ name: 'menu' })} relaunch={launch} />;
  }
}
