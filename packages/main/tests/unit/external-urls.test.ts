import { ErrorCode } from '@app/shared/constants/error-codes';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/errors/AppError';
import { isAllowedExternalUrl, openExternalUrl } from '../../src/modules/security/external-urls';

describe('external-urls security policy', () => {
  it('allows URLs from default ALLOWED_EXTERNAL_URLS without instantiating ExternalUrls', () => {
    expect(isAllowedExternalUrl('https://github.com/BanShan-Alec')).toBe(true);
    expect(isAllowedExternalUrl('https://vite.dev/guide/')).toBe(true);
    expect(isAllowedExternalUrl('https://react.dev/reference/react')).toBe(true);

    expect(isAllowedExternalUrl('https://example.com')).toBe(false);
    expect(isAllowedExternalUrl('https://malicious-site.org/hack')).toBe(false);
    expect(isAllowedExternalUrl('file:///etc/passwd')).toBe(false);
    expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedExternalUrl('data:text/html,test')).toBe(false);
    expect(isAllowedExternalUrl('not-a-valid-url')).toBe(false);
  });

  it('supports isolated custom allowlist without mutating default policy', () => {
    const customOrigins = new Set(['https://custom.example']);

    expect(isAllowedExternalUrl('https://custom.example/docs', customOrigins)).toBe(true);
    expect(isAllowedExternalUrl('https://github.com/BanShan-Alec', customOrigins)).toBe(false);
    expect(isAllowedExternalUrl('https://custom.example/docs')).toBe(false);
  });

  it('opens allowed http(s) URLs through the injected opener adapter', async () => {
    const opener = vi.fn(async () => undefined);

    await openExternalUrl('https://github.com/BanShan-Alec', { openExternal: opener });

    expect(opener).toHaveBeenCalledTimes(1);
    expect(opener).toHaveBeenCalledWith('https://github.com/BanShan-Alec');
  });

  it('rejects non-http(s) protocols with INVALID_PROTOCOL before calling opener', async () => {
    const opener = vi.fn(async () => undefined);

    await expect(
      openExternalUrl('file:///secret?token=abc', { openExternal: opener }),
    ).rejects.toSatisfy((err: unknown) => {
      if (!(err instanceof AppError) || err.code !== ErrorCode.INVALID_PROTOCOL) {
        return false;
      }
      expect(err.message).toContain('file:');
      expect(err.message).not.toContain('token=abc');
      expect(err.message).not.toContain('/secret');
      return true;
    });

    await expect(
      openExternalUrl('javascript:alert(1)', { openExternal: opener }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.code === ErrorCode.INVALID_PROTOCOL,
    );

    expect(opener).not.toHaveBeenCalled();
  });

  it('rejects disallowed origins and malformed URLs with INVALID_ARGUMENT without leaking full URLs', async () => {
    const opener = vi.fn(async () => undefined);

    await expect(
      openExternalUrl('https://malicious-site.org/hack?secret=token123', {
        openExternal: opener,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError &&
        err.code === ErrorCode.INVALID_ARGUMENT &&
        err.message.includes('https://malicious-site.org') &&
        !err.message.includes('secret=token123') &&
        !err.message.includes('/hack'),
    );

    await expect(
      openExternalUrl('not-a-valid-url?secret=leaked', { openExternal: opener }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError &&
        err.code === ErrorCode.INVALID_ARGUMENT &&
        !err.message.includes('not-a-valid-url') &&
        !err.message.includes('secret=leaked'),
    );

    expect(opener).not.toHaveBeenCalled();
  });
});
