/** A rejection must carry a reason the company can read (the cell refuses an empty one too). */
export const canReject = (note: string): boolean => note.trim().length >= 3;
