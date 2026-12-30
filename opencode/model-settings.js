const modelReference = { type: 'string', minLength: 1, maxLength: 512 };
const nullableReference = { anyOf: [modelReference, { type: 'null' }] };
const object = (properties) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const array = (items) => ({ type: 'array', items });
const keyFor = (id) => `agent-model/v1/${id}`;
const validReference = (value) => typeof value === 'string' && value.length <= modelReference.maxLength
  && /^[^/#\s]+\/[^#\s]+(?:#[^#\s]+)?$/u.test(value);

function isAvailable(catalog, reference) {
  if (!validReference(reference)) return false;
  const [id, variant] = reference.split('#');
  return catalog.some((model) => model.id === id
    && (variant === undefined || model.variants.includes(variant)));
}

export function createModelSettings(ctx, ids) {
  if (!ids.length || !ctx.storage || typeof ctx.model?.list !== 'function') return null;
  const roles = new Set(ids);
  const read = (id) => ctx.storage.get(keyFor(id));
  const getCatalog = async () => {
    const { data } = await ctx.model.list({ types: ['chat'] });
    return data.filter((model) => model.enabled !== false).map((model) => ({
      id: `${model.providerID}/${model.id}`,
      name: model.name,
      variants: model.variants.map(({ id }) => id),
    })).filter(({ id }) => !id.includes('#') && validReference(id));
  };

  return {
    async register() {
      const role = { enum: ids };
      const setting = object({ agent: role, model: nullableReference });
      const errors = { unavailable: object({}), invalidModel: object({}) };
      return ctx.rpc.register({
        id: 'oathbound-model-settings',
        methods: {
          list: {
            input: object({}),
            output: object({
              settings: array(object({ ...setting.properties, invalid: { type: 'boolean' } })),
              catalog: array(object({ id: modelReference, name: { type: 'string' }, variants: array(modelReference) })),
            }),
            errors,
          },
          save: { input: setting, output: setting, errors },
        },
      }, {
        list: async (_, call) => {
          try {
            const [settings, catalog] = await Promise.all([
              Promise.all(ids.map(async (agent) => {
                const model = await read(agent);
                const valid = validReference(model);
                return { agent, model: valid ? model : null, invalid: model !== undefined && !valid };
              })),
              getCatalog(),
            ]);
            return { settings, catalog };
          } catch {
            return call.error('unavailable', 'Could not load Oathbound model settings.', {});
          }
        },
        save: async ({ agent, model }, call) => {
          if (!roles.has(agent)) return call.error('unavailable', 'Unknown Oathbound agent.', {});
          try {
            if (model === null) {
              await ctx.storage.remove(keyFor(agent));
              return { agent, model };
            }
            if (isAvailable(await getCatalog(), model)) {
              await ctx.storage.set(keyFor(agent), model);
              return { agent, model };
            }
          } catch {
            return call.error('unavailable', 'Could not save the Oathbound model preference.', {});
          }
          return call.error('invalidModel', 'Model or reasoning effort unavailable. Refresh the catalog and choose again.', {});
        },
      });
    },
    async before(event) {
      const input = event.input;
      if (event.tool !== 'subagent' || !roles.has(input?.agent) || input.sessionID || input.model) return;
      let model;
      try {
        model = await read(input.agent);
        if (model === undefined) return;
        const { route, ...rest } = input;
        // Native config can run after our transform. Read the final agent, not the transform's draft.
        const { data: agent } = await ctx.agent.get({ agentID: input.agent });
        if (agent?.model) {
          event.input = rest;
          return;
        }
        if (isAvailable(await getCatalog(), model)) {
          event.input = { ...rest, model };
          return;
        }
      } catch {
        throw new Error(`Oathbound: could not read or validate the model preference for ${input.agent}. Check Settings > Oathbound.`);
      }
      throw new Error(`Oathbound: the saved model or reasoning effort for ${input.agent} is unavailable. Select another model or Auto in Settings > Oathbound.`);
    },
  };
}
