import {
  IFCMATERIAL, IFCPROJECT, IFCRELASSOCIATESMATERIAL, IFCRELDEFINESBYPROPERTIES, IFCRELDEFINESBYTYPE,
  IFCRELFILLSELEMENT, IFCRELVOIDSELEMENT, IFCSIUNIT, IfcAPI,
} from 'web-ifc';

type Value = string | number | boolean;
export type IfcProperty = { group: string; name: string; value: Value; unit: string | null; source: '构件' | '类型' };
export type IfcQuantity = Omit<IfcProperty, 'value'> & { value: number; key: string; kind: string; method: string | null };
export type IfcAttributes = {
  typeName: string | null; materials: string[]; properties: IfcProperty[]; quantities: IfcQuantity[]; external: boolean | null;
};

const quantityFields = [
  ['LengthValue', 'LENGTHUNIT', '长度'], ['AreaValue', 'AREAUNIT', '面积'],
  ['VolumeValue', 'VOLUMEUNIT', '体积'], ['WeightValue', 'MASSUNIT', '重量'],
  ['CountValue', 'COUNT', '计数'], ['TimeValue', 'TIMEUNIT', '时间'],
] as const;

function value(input: unknown): Value | null {
  if (input && typeof input === 'object' && 'value' in input) return value(input.value);
  if (typeof input === 'string') return input.trim().replace(/[\u0000-\u001f]/g, ' ').slice(0, 200) || null;
  if ((typeof input === 'number' && Number.isFinite(input)) || typeof input === 'boolean') return input;
  return null;
}

function name(input: unknown) {
  const label = value(input);
  return typeof label === 'string' ? label : null;
}

function handles(input: unknown): number[] {
  if (Array.isArray(input)) return input.flatMap(handles);
  if (!input || typeof input !== 'object' || !('value' in input)) return [];
  if (typeof input.value === 'number' && Number.isInteger(input.value) && input.value > 0) return [input.value];
  return Array.isArray(input.value) ? input.value.flatMap(handles) : [];
}

export function ifcAttributeReader(api: IfcAPI, model: number) {
  const direct = new Map<number, number[]>();
  const assignedType = new Map<number, number>();
  const assignedMaterials = new Map<number, number[]>();
  const fill = new Map<number, number>();
  const openings = new Map<number, number>();
  const load = (id: number | undefined) => id === undefined ? undefined : api.GetLine(model, id);

  function relations(type: number, process: (relation: ReturnType<typeof load>) => void) {
    const keys = api.GetLineIDsWithType(model, type);
    for (let i = 0; i < keys.size(); i += 1) process(load(keys.get(i)));
  }
  function add(target: Map<number, number[]>, objects: unknown, definitions: unknown) {
    const values = handles(definitions);
    for (const id of handles(objects)) target.set(id, [...(target.get(id) ?? []), ...values]);
  }

  relations(IFCRELDEFINESBYPROPERTIES, (row) => add(direct, row?.RelatedObjects, row?.RelatingPropertyDefinition));
  relations(IFCRELDEFINESBYTYPE, (row) => {
    const [type] = handles(row?.RelatingType);
    if (type !== undefined) for (const id of handles(row?.RelatedObjects)) assignedType.set(id, type);
  });
  relations(IFCRELASSOCIATESMATERIAL, (row) => add(assignedMaterials, row?.RelatedObjects, row?.RelatingMaterial));
  relations(IFCRELVOIDSELEMENT, (row) => {
    const [opening] = handles(row?.RelatedOpeningElement);
    const [building] = handles(row?.RelatingBuildingElement);
    if (opening && building) openings.set(opening, building);
  });
  relations(IFCRELFILLSELEMENT, (row) => {
    const [object] = handles(row?.RelatedBuildingElement);
    const [opening] = handles(row?.RelatingOpeningElement);
    const building = openings.get(opening);
    if (object && building) fill.set(object, building);
  });

  const units = new Map<string, number>();
  relations(IFCPROJECT, (project) => {
    const group = load(handles(project?.UnitsInContext)[0]);
    for (const id of handles(group?.Units)) {
      const type = name(load(id)?.UnitType);
      if (type) units.set(type, id);
    }
  });
  function formatUnit(unitId: number | undefined) {
    const line = load(unitId);
    if (!line) return null;
    if (line.type !== IFCSIUNIT) return name(line.Name);
    const unitName = name(line.Name);
    const prefix = name(line.Prefix);
    const prefixes: Record<string, string> = { MILLI: 'm', CENTI: 'c', DECI: 'd', KILO: 'k', MICRO: 'μ', MEGA: 'M' };
    const symbols: Record<string, string> = { METRE: 'm', SQUARE_METRE: 'm²', CUBIC_METRE: 'm³', GRAM: 'g', SECOND: 's', RADIAN: 'rad', PASCAL: 'Pa', WATT: 'W', KELVIN: 'K' };
    if (unitName && symbols[unitName] && (!prefix || prefixes[prefix])) return (prefix ? prefixes[prefix] : '') + symbols[unitName];
    return [prefix, unitName].filter(Boolean).join(' ') || null;
  }

  const materialCache = new Map<number, string[]>();
  function materialNames(id: number, seen = new Set<number>()): string[] {
    const cached = materialCache.get(id);
    if (cached) return cached;
    if (seen.has(id) || seen.size >= 12) return [];
    seen.add(id);
    const row = load(id);
    if (!row) return [];
    const result = row.type === IFCMATERIAL ? [name(row.Name)].filter((item): item is string => Boolean(item))
      : ['Materials', 'Material', 'MaterialLayers', 'MaterialProfiles', 'MaterialConstituents', 'ForLayerSet', 'ForProfileSet']
        .flatMap((field) => handles(row[field]).flatMap((child) => materialNames(child, seen)));
    materialCache.set(id, result);
    return result;
  }

  type Member = { group: string; label: string; entity: ReturnType<typeof load>; method: string | null; kind: 'property' | 'quantity' };
  const sets = new Map<number, Member[]>();
  function members(id: number): Member[] {
    const existing = sets.get(id);
    if (existing) return existing;
    const row = load(id);
    if (!row) return [];
    const group = name(row.Name) ?? '#' + id;
    const method = name(row.MethodOfMeasurement);
    const list: Member[] = [];
    for (const kind of ['property', 'quantity'] as const) {
      for (const ref of handles(kind === 'property' ? row.HasProperties : row.Quantities).slice(0, 120)) {
        const entity = load(ref);
        const label = name(entity?.Name);
        if (label) list.push({ group, label, entity, method, kind });
      }
    }
    sets.set(id, list);
    return list;
  }

  const cache = new Map<number, IfcAttributes>();
  function attributes(id: number): IfcAttributes {
    const cached = cache.get(id);
    if (cached) return cached;
    const typeId = assignedType.get(id);
    const type = load(typeId);
    const materialIds = assignedMaterials.get(id) ?? (typeId === undefined ? undefined : assignedMaterials.get(typeId)) ?? [];
    const properties = new Map<string, IfcProperty>();
    const quantities = new Map<string, IfcQuantity>();

    function apply(setIds: number[], source: IfcProperty['source']) {
      for (const setId of setIds.slice(0, 70)) {
        for (const { group, label, entity, method, kind } of members(setId)) {
          const key = JSON.stringify([group, label]);
          const explicit = handles(entity.Unit)[0];
          if (kind === 'property') {
            const raw = value(entity.NominalValue) ?? value(entity.SetPointValue);
            const options = entity.EnumerationValues ?? entity.ListValues;
            const selected = raw ?? (Array.isArray(options) ? options.map(value).filter((item) => item !== null).join('、').slice(0, 200) : null);
            if (selected !== null && (properties.has(key) || properties.size < 180)) {
              properties.set(key, { group, name: label, value: selected, unit: formatUnit(explicit), source });
            }
          } else {
            for (const [field, dimension, description] of quantityFields) {
              const amount = value(entity[field]);
              if (typeof amount !== 'number') continue;
              const unit = dimension === 'COUNT' && !explicit ? '件' : formatUnit(explicit ?? units.get(dimension));
              if (quantities.has(key) || quantities.size < 80) quantities.set(key, { key, group, name: label, value: amount, unit, kind: description, method, source });
              break;
            }
          }
        }
      }
    }
    apply(typeId === undefined ? [] : [...handles(type?.HasPropertySets), ...(direct.get(typeId) ?? [])], '类型');
    apply(direct.get(id) ?? [], '构件');
    const flags = [...properties.values()].filter(({ name }) => name.toLowerCase() === 'isexternal');
    const explicitFlags = flags.filter(({ source }) => source === '构件');
    const booleans = (explicitFlags.length ? explicitFlags : flags).map(({ value: item }) => typeof item === 'string' ? item.toUpperCase() : item);
    const yes = booleans.some((item) => item === true || item === 'T' || item === '.T.' || item === 'TRUE');
    const no = booleans.some((item) => item === false || item === 'F' || item === '.F.' || item === 'FALSE');
    const result: IfcAttributes = {
      typeName: name(type?.Name), materials: [...new Set(materialIds.flatMap((ref) => materialNames(ref)))].slice(0, 80),
      properties: [...properties.values()], quantities: [...quantities.values()], external: yes === no ? null : yes,
    };
    cache.set(id, result);
    return result;
  }

  return { attributes, outside: (id: number, info: IfcAttributes, type: string) => {
    if (type.toUpperCase() === 'IFCROOF') return true;
    if (info.external !== null) return info.external;
    const host = fill.get(id);
    return host !== undefined && attributes(host).external === true;
  } };
}

