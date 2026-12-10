import type { ClarivoProject } from '../types/clarivo.ts';
import { hydrateLegacyBriefMetadata } from './evidence.ts';
import { validateStoredProjects } from './validation.ts';

const STORAGE_KEY = 'clarivo_projects_v1';

export function loadProjects(): ClarivoProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return validateStoredProjects(parsed).map((project) => ({
      ...project,
      brief: hydrateLegacyBriefMetadata(project.brief, project.rawInput),
    }));
  } catch {
    return [];
  }
}

export function saveProjects(projects: ClarivoProject[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
  } catch (err) {
    console.error('Failed to persist CLARIVO projects to localStorage:', err);
  }
}

export function upsertProject(project: ClarivoProject): ClarivoProject[] {
  const existing = loadProjects();
  const idx = existing.findIndex((p) => p.id === project.id);
  const next =
    idx >= 0
      ? existing.map((p, i) => (i === idx ? project : p))
      : [project, ...existing];
  saveProjects(next);
  return next;
}

export function removeProject(projectId: string): ClarivoProject[] {
  const existing = loadProjects();
  const next = existing.filter((p) => p.id !== projectId);
  saveProjects(next);
  return next;
}
