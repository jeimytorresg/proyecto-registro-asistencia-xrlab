export const OBSERVATION_MIN_LENGTH = 10;
export const OBSERVATION_MAX_LENGTH = 1000;

export function isObservationValid(text: string): boolean {
  const length = [...text.trim()].length;

  return length >= OBSERVATION_MIN_LENGTH && length <= OBSERVATION_MAX_LENGTH;
}
