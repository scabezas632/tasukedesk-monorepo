// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import AvatarCropDialog from '../AvatarCropDialog.vue';

const png = (size = 1000) => new File([new Uint8Array(size)], 'me.png', { type: 'image/png' });

function make(options: { dimensions?: { width: number; height: number }; save?: (image: Blob) => Promise<{ ok: true } | { ok: false; code: string }> } = {}) {
  const save = vi.fn(options.save ?? (() => Promise.resolve({ ok: true as const })));
  const encode = vi.fn(() => Promise.resolve(new Blob(['cropped'], { type: 'image/webp' })));
  const wrapper = mount(AvatarCropDialog, {
    props: { open: true, name: 'Ana Rivas', save, readImage: () => Promise.resolve(options.dimensions ?? { width: 1200, height: 800 }), encode },
    attachTo: document.body,
  });
  return { wrapper, save, encode };
}

async function pick(wrapper: ReturnType<typeof make>['wrapper'], file: File): Promise<void> {
  const input = wrapper.get('input[type="file"]');
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
  await input.trigger('change');
  await flushPromises();
}

describe('the avatar cropper (ADR-0102 §2.1, §2.8)', () => {
  it('offers a labelled file choice that accepts only the types the API takes', () => {
    const { wrapper } = make();
    expect(wrapper.get('input[type="file"]').attributes('accept')).toBe('image/png,image/jpeg,image/webp');
    expect(wrapper.get('[data-part="choose-file"]').text()).toBe('Elegir un archivo');
    wrapper.unmount();
  });

  it('refuses a type or a size before reading it, in words, and asks nothing of the server', async () => {
    const { wrapper, save } = make();
    await pick(wrapper, new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' }));
    expect(wrapper.get('[data-part="crop-refused"]').text()).toContain('no es PNG, JPEG ni WebP');
    await pick(wrapper, png(5 * 1024 * 1024 + 1));
    expect(wrapper.get('[data-part="crop-refused"]').text()).toContain('demasiado grande');
    expect(wrapper.find('[data-part="crop-stage"]').exists()).toBe(false);
    expect(save).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('refuses an image smaller than 128 px', async () => {
    const { wrapper } = make({ dimensions: { width: 100, height: 300 } });
    await pick(wrapper, png());
    expect(wrapper.get('[data-part="crop-refused"]').text()).toContain('menos de 128 px');
    wrapper.unmount();
  });

  it('is a named, focusable crop with its keyboard instructions and a named preview', async () => {
    const { wrapper } = make();
    await pick(wrapper, png());
    const stage = wrapper.get('[data-part="crop-stage"]');
    expect(stage.attributes('tabindex')).toBe('0');
    expect(stage.attributes('aria-label')).toBe('Recorte de la imagen');
    const instructions = wrapper.get(`#${stage.attributes('aria-describedby') ?? 'none'}`);
    expect(instructions.text()).toContain('Flechas');
    expect(wrapper.get('[data-part="crop-preview"] img').attributes('alt')).toBe('Foto de perfil de Ana Rivas');
    wrapper.unmount();
  });

  it('moves with the arrows and zooms with + and -, saying the zoom in the live region', async () => {
    const { wrapper } = make();
    await pick(wrapper, png());
    const stage = wrapper.get('[data-part="crop-stage"]');
    const before = stage.attributes('data-crop');
    await stage.trigger('keydown', { key: 'ArrowRight' });
    expect(stage.attributes('data-crop')).not.toBe(before);
    await stage.trigger('keydown', { key: '+' });
    expect(wrapper.get('[data-part="crop-live"]').text()).toBe('Zoom 1,1×');
    await wrapper.get('[data-part="zoom-out"]').trigger('click');
    expect(wrapper.get('[data-part="crop-live"]').text()).toBe('Zoom 1×');
    wrapper.unmount();
  });

  it('says when the image reaches its edge, so a key that moves nothing is not silent', async () => {
    const { wrapper } = make();
    await pick(wrapper, png());
    const stage = wrapper.get('[data-part="crop-stage"]');
    await stage.trigger('keydown', { key: 'ArrowUp' });
    expect(wrapper.get('[data-part="crop-live"]').text()).toBe('La imagen llegó al borde.');
    wrapper.unmount();
  });

  it('confirms with Enter: the cropped square goes to `save`, and the dialog asks to close', async () => {
    const { wrapper, save, encode } = make();
    await pick(wrapper, png());
    await wrapper.get('[data-part="crop-stage"]').trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(encode).toHaveBeenCalledWith(expect.anything(), { x: 200, y: 0, side: 800 }, 512);
    expect(save).toHaveBeenCalledWith(expect.any(Blob));
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  it('keeps the crop open with the server’s refusal in words', async () => {
    const { wrapper } = make({ save: () => Promise.resolve({ ok: false, code: 'INVALID_AVATAR_IMAGE' }) });
    await pick(wrapper, png());
    await wrapper.get('[data-part="save-crop"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="crop-refused"]').text()).toContain('No pudimos leer esa imagen');
    expect(wrapper.emitted('close')).toBeUndefined();
    wrapper.unmount();
  });
});
