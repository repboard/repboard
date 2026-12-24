/**
 * LiftTrace's secrets in user settings (lib/secret-settings.js).
 *
 * WRITE_ONLY: only the server uses them, so they're never sent back (a
 * phone with a server sends its notifications through it).
 * ENCRYPTED: the app uses them itself (it calls the AI provider and
 * ExerciseDB directly), so the account's own app still gets them.
 * radioToken and radioPassword belong to the radio, which RepBoard removed,
 * and ntInstanceToken belonged to the NutriTrace connection, which RepBoard
 * removed. They stay write-only so a value an older database still holds is
 * sealed at startup and never sent to any app.
 */
export const WRITE_ONLY_SETTINGS = new Set(['ntInstanceToken', 'ntfyToken', 'gotifyToken', 'radioToken', 'radioPassword']);
export const ENCRYPTED_SETTINGS = new Set(['aiApiKey', 'exerciseDbApiKey']);
