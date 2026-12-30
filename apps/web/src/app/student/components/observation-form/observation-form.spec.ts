import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ObservationForm } from './observation-form';

describe('ObservationForm', () => {
  function create(inputs: Record<string, unknown> = {}): {
    fixture: ComponentFixture<ObservationForm>;
    element: HTMLElement;
    submitted: string[];
  } {
    const fixture = TestBed.createComponent(ObservationForm);
    const submitted: string[] = [];
    fixture.componentInstance.submitted.subscribe((text) => submitted.push(text));
    fixture.componentRef.setInput('entryAt', '2026-12-01T18:00:00.000Z');
    Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
    fixture.detectChanges();
    return { fixture, element: fixture.nativeElement as HTMLElement, submitted };
  }

  function write(element: HTMLElement, text: string): void {
    const field = element.querySelector('textarea') as HTMLTextAreaElement;
    field.value = text;
    field.dispatchEvent(new Event('input'));
    element.querySelector('form')?.dispatchEvent(new Event('submit'));
  }

  it('envía el motivo sin espacios sobrantes', () => {
    const { element, submitted } = create();

    write(element, '  Vine a terminar la práctica  ');

    expect(submitted).toEqual(['Vine a terminar la práctica']);
  });

  it.each(['', '   corto   ', '          '])('con «%s» avisa que falta texto y no envía', (text) => {
    const { fixture, element, submitted } = create();

    write(element, text);
    fixture.detectChanges();

    expect(submitted).toEqual([]);
    expect(element.textContent).toContain('Escribe al menos 10 caracteres.');
    expect(element.querySelector('textarea')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('quita el aviso en cuanto la persona vuelve a escribir', () => {
    const { fixture, element } = create();
    write(element, 'corto');

    fixture.componentInstance.form.controls.observation.setValue('corto pero sigo');
    fixture.detectChanges();

    expect(element.textContent).not.toContain('Escribe al menos');
  });

  it('muestra el error del servidor y bloquea los botones mientras envía', () => {
    const { element } = create({ busy: true, error: 'Sin conexión' });

    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Sin conexión');
    expect([...element.querySelectorAll('button')].every((button) => button.disabled)).toBe(true);
  });
});
