import { describe, it, expect } from 'vitest';

// Routing pulls in handlers that reach the database at import time.
process.env.EVE_DB_PATH = ':memory:';

const { match, buttonRoutes, modalRoutes, stringSelectRoutes } = await import('../interactions.js');
const { handleSetupConfirm, handleSetupTimezoneSelect } = await import('../commands/setup.js');
const { handleButton, handleModal, handleLocationTypeSelect } = await import('../events/preview.js');
const { handleDeleteButton, handleDeleteModal } = await import('../events/delete.js');

describe('button routing', () => {
  it('sends the setup wizard confirm button to the wizard, not the event flow', () => {
    // Regression guard: 'eve_setup_confirm' also matches the 'eve_setup_'
    // prefix used by event detection. Exact routes must win.
    expect(match(buttonRoutes, 'eve_setup_confirm')).toBe(handleSetupConfirm);
  });

  it('sends a detection setup button to the event flow', () => {
    expect(match(buttonRoutes, 'eve_setup_123456789')).toBe(handleButton);
  });

  it('routes the delete-flow buttons to the delete handler', () => {
    expect(match(buttonRoutes, 'eve_delcleanup_123')).toBe(handleDeleteButton);
    expect(match(buttonRoutes, 'eve_deldismiss_123')).toBe(handleDeleteButton);
  });

  it('does not confuse eve_dismiss_ with eve_deldismiss_', () => {
    expect(match(buttonRoutes, 'eve_dismiss_123')).toBe(handleButton);
    expect(match(buttonRoutes, 'eve_deldismiss_123')).toBe(handleDeleteButton);
  });

  it('routes the remaining preview buttons', () => {
    for (const id of ['eve_confirm_1', 'eve_edit_1', 'eve_cancel_1', 'eve_picture_1']) {
      expect(match(buttonRoutes, id)).toBe(handleButton);
    }
  });

  it('ignores ids it does not own', () => {
    expect(match(buttonRoutes, 'something_else')).toBeUndefined();
    expect(match(buttonRoutes, 'eve_unknown_1')).toBeUndefined();
  });
});

describe('modal routing', () => {
  it('separates the delete modal from the edit modal', () => {
    expect(match(modalRoutes, 'eve_delmodal_1')).toBe(handleDeleteModal);
    expect(match(modalRoutes, 'eve_modal_1')).toBe(handleModal);
    expect(match(modalRoutes, 'eve_picmodal_1')).toBe(handleModal);
  });

  it('ignores unknown modal ids', () => {
    expect(match(modalRoutes, 'eve_other_1')).toBeUndefined();
  });
});

describe('string select routing', () => {
  it('routes the timezone select and the location type select separately', () => {
    expect(match(stringSelectRoutes, 'eve_setup_timezone')).toBe(handleSetupTimezoneSelect);
    expect(match(stringSelectRoutes, 'eve_loctype_123')).toBe(handleLocationTypeSelect);
  });
});
