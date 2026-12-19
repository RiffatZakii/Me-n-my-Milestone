import { useEffect } from 'react';
import type { CelestialBodyId } from './SolarSystemView';
import { SubjectTugasView } from './SubjectTugasView';

interface BlankPageProps {
  bodyId: CelestialBodyId;
  isFullscreen: boolean;
  onEnterFullscreen: () => Promise<void> | void;
  onExitFullscreen: () => Promise<void> | void;
  onBackToSolar: () => void;
  onBackToLanding: () => void;
}

export const BODY_SUBJECT_TITLES: Record<CelestialBodyId, string> = {
  sun: 'PAI',
  mercury: 'PKN',
  venus: 'B. Indonesia',
  earth: 'B. Inggris',
  mars: 'Matematika',
  ceres: 'IPS',
  jupiter: 'IPA',
  saturn: 'PJOK',
  uranus: 'Seni Budaya',
  neptune: 'B. Sunda',
  pluto: 'Informatika',
  haumea: 'Leadership',
  makemake: 'GE',
  eris: 'BK',
};

export function BlankPage({
  bodyId,
  isFullscreen,
  onEnterFullscreen,
  onExitFullscreen,
  onBackToSolar,
  onBackToLanding,
}: BlankPageProps) {
  const title = BODY_SUBJECT_TITLES[bodyId];

  useEffect(() => {
    window.scrollTo(0, 0);
    const prevTitle = document.title;
    document.title = `${title} — Me and My Milestone | Riffat Zaki Arrabani`;
    return () => {
      document.title = prevTitle;
    };
  }, [title]);

  return (
    <SubjectTugasView
      bodyId={bodyId}
      title={title}
      isFullscreen={isFullscreen}
      onEnterFullscreen={onEnterFullscreen}
      onExitFullscreen={onExitFullscreen}
      onBackToSolar={onBackToSolar}
      onBackToLanding={onBackToLanding}
    />
  );
}
