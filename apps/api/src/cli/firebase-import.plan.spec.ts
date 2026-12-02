import { parseFirebaseExport, planFirebaseImport, type ProfileSnapshot } from './firebase-import.plan';

const profile = (overrides: Partial<ProfileSnapshot> = {}): ProfileSnapshot => ({
  id: 'p-1',
  firebaseUid: 'uid-1',
  email: 'ana@xrlab.test',
  hasPassword: false,
  ...overrides,
});

describe('parseFirebaseExport', () => {
  it('lee el formato JSON de `firebase auth:export`', () => {
    const users = parseFirebaseExport({
      users: [{ localId: 'uid-1', email: 'ana@xrlab.test', passwordHash: 'aGFzaA==', salt: 'c2FsdA==', extra: 1 }],
    });

    expect(users).toEqual([{ localId: 'uid-1', email: 'ana@xrlab.test', passwordHash: 'aGFzaA==', salt: 'c2FsdA==' }]);
  });

  it('rechaza un archivo que no es un export de usuarios', () => {
    expect(() => parseFirebaseExport({ usuarios: [] })).toThrow(/auth:export/);
  });
});

describe('planFirebaseImport', () => {
  it('importa el hash de quien tenía contraseña en Firebase, encontrando el perfil por UID', () => {
    const plan = planFirebaseImport(
      [{ localId: 'uid-1', email: 'otro@xrlab.test', passwordHash: 'aGFzaA==', salt: 'c2FsdA==' }],
      [profile()],
    );

    expect(plan.actions).toEqual([
      { kind: 'IMPORT_HASH', profileId: 'p-1', email: 'ana@xrlab.test', hash: 'aGFzaA==', salt: 'c2FsdA==' },
    ]);
  });

  it('si el UID no coincide, busca el perfil por correo sin distinguir mayúsculas', () => {
    const plan = planFirebaseImport(
      [{ localId: 'uid-x', email: 'ANA@xrlab.test', passwordHash: 'aGFzaA==', salt: 'c2FsdA==' }],
      [profile({ firebaseUid: 'manual-student-1' })],
    );

    expect(plan.actions[0]).toMatchObject({ kind: 'IMPORT_HASH', profileId: 'p-1' });
  });

  it('habilita el primer ingreso de quien nunca definió contraseña en Firebase', () => {
    const plan = planFirebaseImport([{ localId: 'uid-1', email: 'ana@xrlab.test' }], [profile()]);

    expect(plan.actions).toEqual([{ kind: 'ENABLE_FIRST_ACCESS', profileId: 'p-1', email: 'ana@xrlab.test' }]);
  });

  it('no toca a quien ya tiene contraseña en XRLAB ni a cuentas deshabilitadas en Firebase', () => {
    const plan = planFirebaseImport(
      [
        { localId: 'uid-1', passwordHash: 'aGFzaA==', salt: 'c2FsdA==' },
        { localId: 'uid-2', passwordHash: 'aGFzaA==', salt: 'c2FsdA==', disabled: true },
      ],
      [profile({ hasPassword: true }), profile({ id: 'p-2', firebaseUid: 'uid-2', email: 'b@xrlab.test' })],
    );

    expect(plan.actions).toEqual([]);
    expect(plan.skipped).toEqual([
      { email: 'ana@xrlab.test', reason: 'ya tiene contraseña en XRLAB' },
      { email: 'b@xrlab.test', reason: 'deshabilitada en Firebase' },
    ]);
  });

  it('informa los usuarios de Firebase sin perfil y los perfiles que no están en el export', () => {
    const plan = planFirebaseImport(
      [{ localId: 'uid-9', email: 'fantasma@xrlab.test' }],
      [profile({ email: 'solo-xrlab@xrlab.test' })],
    );

    expect(plan.withoutProfile).toEqual(['fantasma@xrlab.test']);
    expect(plan.profilesNotExported).toEqual(['solo-xrlab@xrlab.test']);
  });
});
