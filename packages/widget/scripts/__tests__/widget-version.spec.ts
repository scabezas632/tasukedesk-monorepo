// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { widgetVersionOf } from '../widget-version.mjs';

// ADR-0118 §8: the bundle says which widget version opened a ticket. The release and the image builds pass TASUKE_VERSION, like the API's.
describe('the widget version of a build', () => {
  it('is TASUKE_VERSION when the build has one', () => {
    expect(widgetVersionOf({ TASUKE_VERSION: ' 0.12.0 ' })).toBe('0.12.0');
    expect(widgetVersionOf({ TASUKE_VERSION: 'abc1234' })).toBe('abc1234');
  });

  it('is dev for a build without one', () => {
    expect(widgetVersionOf({})).toBe('dev');
    expect(widgetVersionOf({ TASUKE_VERSION: '  ' })).toBe('dev');
  });

  it('fails the build on a malformed one, naming the variable only', () => {
    expect(() => widgetVersionOf({ TASUKE_VERSION: '1.0 "quoted"' })).toThrow(/^TASUKE_VERSION is not a valid version$/);
  });
});
