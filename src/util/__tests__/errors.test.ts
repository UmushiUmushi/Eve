import { describe, it, expect } from 'vitest';
import {
  extractDiscordErrorDetail,
  EveError,
  EventExpiredError,
  AlreadyTrackedError,
  ThreadExistsError,
  ThreadCreationError,
  EventCreationError,
  DeleteFlowExpiredError,
  CleanupPromptExpiredError,
} from '../errors.js';

describe('extractDiscordErrorDetail', () => {
  it('pulls the human-readable line out of a Discord form-body error', () => {
    const raw = 'Invalid Form Body\nscheduled_start_time[BASE_TYPE_BAD_DATE]: Cannot schedule event in the past.';
    expect(extractDiscordErrorDetail(raw)).toBe('Cannot schedule event in the past.');
  });

  it('takes the last detail when several fields failed', () => {
    const raw = [
      'Invalid Form Body',
      'name[BASE_TYPE_REQUIRED]: This field is required.',
      'description[BASE_TYPE_MAX_LENGTH]: Must be 1000 or fewer in length.',
    ].join('\n');
    expect(extractDiscordErrorDetail(raw)).toBe('Must be 1000 or fewer in length.');
  });

  it('returns the message unchanged when it has no field detail', () => {
    expect(extractDiscordErrorDetail('Missing Permissions')).toBe('Missing Permissions');
  });

  it('handles an empty string', () => {
    expect(extractDiscordErrorDetail('')).toBe('');
  });
});

describe('error classes', () => {
  it('are all EveErrors, so their text is safe to show users', () => {
    const errors = [
      new EventExpiredError(),
      new AlreadyTrackedError(),
      new ThreadExistsError(),
      new ThreadCreationError(),
      new EventCreationError(),
      new DeleteFlowExpiredError(),
      new CleanupPromptExpiredError(),
    ];
    for (const err of errors) {
      expect(err).toBeInstanceOf(EveError);
      expect(err).toBeInstanceOf(Error);
      expect(err.message.length).toBeGreaterThan(0);
      expect(err.name).not.toBe('EveError');
    }
  });

  it('appends a detail when one is supplied', () => {
    expect(new EventCreationError('Cannot schedule event in the past.').message)
      .toBe('Failed to create scheduled event — Cannot schedule event in the past.');
    expect(new ThreadCreationError('Missing Permissions').message)
      .toBe('Failed to create event thread — Missing Permissions.');
  });

  it('reads sensibly with no detail', () => {
    expect(new EventCreationError().message).toBe('Failed to create scheduled event.');
    expect(new ThreadExistsError().message).toBe('This message already has a thread.');
  });
});
