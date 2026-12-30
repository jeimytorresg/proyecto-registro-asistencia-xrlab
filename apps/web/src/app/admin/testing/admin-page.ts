import type { Provider, Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AdminCatalogs } from '../../core/models/admin-pc4.models';

export const CATALOGS: AdminCatalogs = {
  careers: [{ id: 'c-1', name: 'Computación', active: true }],
  practiceTypes: [{ id: 'pt-1', name: 'Vinculación', active: true }],
  teachers: [
    { id: 't-1', institutionalEmail: 'docente@xrlab.test', firstName: 'Diego', lastName: 'Docente', active: true },
  ],
  students: [
    {
      id: 's-1',
      universityCode: 'EST-1',
      email: 'ana@xrlab.test',
      firstName: 'Ana',
      lastName: 'Pérez',
      careerId: 'c-1',
      practiceTypeId: null,
      active: true,
    },
  ],
  periods: [
    { id: 'p-1', name: 'Periodo actual', startDate: '2026-10-01', endDate: '2027-02-28', isActive: true },
    { id: 'p-0', name: 'Periodo pasado', startDate: '2026-04-01', endDate: '2026-08-31', isActive: false },
  ],
  kiosks: [{ id: 'k-1', code: 'XR-1', name: 'Entrada', location: 'Lab', active: true, lastSeenAt: null }],
};

export interface AdminPage {
  text(): string;
  alert(kind: 'ok' | 'err'): string | null;
  value(selector: string): string;
  fill(values: Record<string, string>): void;
  click(label: string, rowText?: string): Promise<void>;
  submit(): Promise<void>;
}

export async function openAdminPage(component: Type<unknown>, providers: Provider[]): Promise<AdminPage> {
  TestBed.configureTestingModule({ imports: [component], providers: [provideRouter([]), ...providers] });
  const fixture = TestBed.createComponent(component);
  const root = fixture.nativeElement as HTMLElement;

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }

  function find<Found extends HTMLElement>(selector: string): Found {
    const element = root.querySelector<Found>(selector);

    if (!element) {
      throw new Error(`No existe ${selector}`);
    }

    return element;
  }

  await settle();

  return {
    text: () => root.textContent ?? '',
    alert: (kind) => root.querySelector(`app-alert[kind="${kind}"]`)?.textContent?.trim() ?? null,
    value: (selector) => find<HTMLInputElement>(selector).value,
    fill: (values) => {
      for (const [selector, value] of Object.entries(values)) {
        const field = find<HTMLInputElement>(selector);
        field.value = value;
        field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input'));
      }
    },
    click: async (label, rowText = '') => {
      const scope = rowText
        ? [...root.querySelectorAll('tr')].find((row) => row.textContent?.includes(rowText))
        : root;
      const button = [...(scope?.querySelectorAll('button') ?? [])].find((each) => each.textContent?.trim() === label);

      if (!button) {
        throw new Error(`No existe el botón ${label}`);
      }

      button.click();
      await settle();
    },
    submit: async () => {
      find<HTMLFormElement>('form').dispatchEvent(new Event('submit'));
      await settle();
    },
  };
}
