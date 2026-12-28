/**
 * A project: chats that belong together, with the instructions and files they share (since
 * 6.0; platform ADR-026 §8). The limits are the platform's (`lib/jobs/projects.py`).
 */

export const MAX_PROJECT_TITLE_CHARS = 200;
export const MAX_PROJECT_DESCRIPTION_CHARS = 2000;
/** Told to every run in the project, so every turn pays for them. */
export const MAX_PROJECT_INSTRUCTIONS_CHARS = 16000;
export const MAX_PROJECT_FILES = 100;
