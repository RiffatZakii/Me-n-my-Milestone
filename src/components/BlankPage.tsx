import { useEffect } from 'react';
import type { CelestialBodyId } from './SolarSystemView';
import { SubjectTugasView } from './SubjectTugasView';

interface BlankPageProps {
  bodyId: CelestialBodyId;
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

export function BlankPage({ bodyId, onBackToSolar, onBackToLanding }: BlankPageProps) {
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
      onBackToSolar={onBackToSolar}
      onBackToLanding={onBackToLanding}
    />
  );
}
