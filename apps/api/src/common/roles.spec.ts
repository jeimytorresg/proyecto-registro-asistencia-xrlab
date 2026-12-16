import { isUserRole, USER_ROLES } from './roles';

describe('isUserRole', () => {
  it.each(USER_ROLES)('acepta el rol %s', (role) => {
    expect(isUserRole(role)).toBe(true);
  });

  it.each([['admin'], ['SUPERUSER'], [''], [null], [undefined], [42], [{ role: 'ADMIN' }]])(
    'rechaza el valor %p',
    (value) => {
      expect(isUserRole(value)).toBe(false);
    },
  );
});
