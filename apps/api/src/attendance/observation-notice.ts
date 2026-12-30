import { dayLabel } from '../jobs/absence-notices.service';
import { type ScheduleBlock, toLocalParts } from '../schedules/schedule-rules';

export interface ObservationNoticeInput {
  studentName: string;
  teacherFirstName: string;
  entryAt: Date;
  timeZone: string;
  blocks: readonly ScheduleBlock[];
  observation: string;
}

export interface ObservationNotice {
  title: string;
  body: string;
  emailText: string;
}

export function buildObservationNotice(input: ObservationNoticeInput): ObservationNotice {
  const local = toLocalParts(input.entryAt, input.timeZone);
  const when = `${dayLabel(local.localDate)} a las ${clock(local.minutesOfDay)}`;
  const slots = input.blocks
    .filter((block) => block.dayOfWeek === local.isoDow)
    .map((block) => `${block.startTime} a ${block.endTime}`)
    .join(', ');
  const schedule = slots ? `Su horario de ese día era ${slots}.` : 'Ese día no tenía horario.';
  const title = `${input.studentName} entró fuera de su horario`;
  const body = `Entró el ${when}. ${schedule}\nMotivo: ${input.observation}`;

  return {
    title,
    body,
    emailText:
      `Hola ${input.teacherFirstName}:\n\n${input.studentName} entró al laboratorio el ${when}, fuera de su horario. ` +
      `${schedule}\n\nMotivo que escribió:\n${input.observation}\n\n` +
      'Puedes ver el registro en XRLAB, en la sección Registros.',
  };
}

function clock(minutesOfDay: number): string {
  const hours = String(Math.floor(minutesOfDay / 60)).padStart(2, '0');
  const minutes = String(minutesOfDay % 60).padStart(2, '0');

  return `${hours}:${minutes}`;
}
