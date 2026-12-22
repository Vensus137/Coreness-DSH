/**
 * The media row's settings: the two independent kind switches, the credential reference and the two
 * selected-model lists.
 *
 * All five fields are volatile: the page writes them through the platform's settings service while the
 * plugin stands, and the plugin's tool set and every call read the live value rather than a snapshot
 * taken at the mount. `apiKeyEnv` names a credential record; it is never a key value.
 *
 * @module @coreness/media/config
 */

import z from '@deepseek-ai/schemastery'

export const Config = z.object({
  /** Whether the image kind is switched on; it still needs at least one selected image model to be active. */
  imageEnabled: z.boolean().default(false).volatile(),
  /** Whether the video kind is switched on; it still needs at least one selected video model to be active. */
  videoEnabled: z.boolean().default(false).volatile(),
  /** The credential reference the QwenCloud Token Plan key lives under; a name, never a value. */
  apiKeyEnv: z.string().role('credential-ref').default('CORENESS_MEDIA_API_KEY').volatile(),
  /** The selected image model ids; the switch plus a non-empty list makes the image kind active. */
  imageModels: z.array(z.string()).default([]).volatile(),
  /** The selected video model ids; the switch plus a non-empty list makes the video kind active. */
  videoModels: z.array(z.string()).default([]).volatile(),
})

/**
 * A volatile field's live value: the box a write reaches, or the plain value.
 *
 * A volatile field arrives as a live reference, defaults included, so a reader that captured it at the
 * mount would read a box rather than the value the page wrote. Plain config objects pass through.
 * @param {unknown} field the config field
 * @returns {unknown} the value it holds now
 */
export function live(field) {
  return typeof field?.get === 'function' ? field.get() : field
}

/**
 * The settings as every call reads them: the two kind switches, the credential reference and the two
 * trimmed model lists, from the live fields.
 * @param {object} config the resolved config
 * @returns {{imageEnabled: boolean, videoEnabled: boolean, apiKeyEnv: string, imageModels: string[], videoModels: string[]}} the live settings
 */
export function settingsOf(config) {
  const listOf = (field) => {
    const value = live(field)
    if (!Array.isArray(value)) return []
    return value.filter((entry) => typeof entry === 'string').map((entry) => entry.trim()).filter((entry) => entry !== '')
  }
  const ref = live(config?.apiKeyEnv)
  return {
    imageEnabled: live(config?.imageEnabled) === true,
    videoEnabled: live(config?.videoEnabled) === true,
    apiKeyEnv: typeof ref === 'string' ? ref.trim() : '',
    imageModels: listOf(config?.imageModels),
    videoModels: listOf(config?.videoModels),
  }
}

/**
 * The tool names the live settings ask for, in registration order. A kind is active only when its
 * switch is on and its model list is non-empty; a switch without models or models without the switch
 * contribute nothing, and a type without active kinds registers no media tool at all.
 * @param {{imageEnabled: boolean, videoEnabled: boolean, imageModels: string[], videoModels: string[]}} settings the live settings
 * @returns {string[]} the tool names
 */
export function toolNamesOf(settings) {
  const names = []
  const images = settings.imageEnabled === true && Array.isArray(settings.imageModels) && settings.imageModels.length > 0
  const videos = settings.videoEnabled === true && Array.isArray(settings.videoModels) && settings.videoModels.length > 0
  if (images || videos) names.push('media_models')
  if (images) names.push('media_image_generate')
  if (videos) names.push('media_video_generate', 'media_video_get')
  return names
}
