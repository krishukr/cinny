import assert from 'node:assert/strict';
import test from 'node:test';
import { watchServiceWorkerUpdates } from '../src/app/utils/serviceWorkerUpdate.ts';

function fixture({
  installed = false,
  accept = false,
  optOut = false,
  storageBlocked = false,
} = {}) {
  const sw = Object.assign(new EventTarget(), { controller: installed ? {} : null });
  let prompts = 0;
  let reloads = 0;
  watchServiceWorkerUpdates(sw, {
    get localStorage() {
      if (storageBlocked) throw new Error('storage denied');
      return {
        getItem: (key) => (key === 'cinny_dont_show_sw_update_prompt' && optOut ? 'true' : null),
      };
    },
    confirm: () => {
      prompts += 1;
      return accept;
    },
    location: {
      reload: () => {
        reloads += 1;
      },
    },
  });
  return {
    switchTo(controller = {}) {
      sw.controller = controller;
      sw.dispatchEvent(new Event('controllerchange'));
    },
    results: () => ({ prompts, reloads }),
  };
}

test('first claim never prompts; an activated replacement prompts and reloads on confirmation', () => {
  const { switchTo, results } = fixture({ accept: true });
  const first = {};
  switchTo(first);
  switchTo(first);
  assert.deepEqual(results(), { prompts: 0, reloads: 0 });
  switchTo();
  assert.deepEqual(results(), { prompts: 1, reloads: 1 });
});

test('declining keeps the page open and does not prompt repeatedly', () => {
  const { switchTo, results } = fixture({ installed: true });
  switchTo(null);
  assert.deepEqual(results(), { prompts: 0, reloads: 0 });
  switchTo();
  switchTo();
  assert.deepEqual(results(), { prompts: 1, reloads: 0 });
});

test('honors the old opt-out and works when storage is unavailable', () => {
  const optedOut = fixture({ installed: true, optOut: true, accept: true });
  optedOut.switchTo();
  assert.deepEqual(optedOut.results(), { prompts: 0, reloads: 0 });
  const blocked = fixture({ installed: true, storageBlocked: true, accept: true });
  blocked.switchTo();
  assert.deepEqual(blocked.results(), { prompts: 1, reloads: 1 });
});
