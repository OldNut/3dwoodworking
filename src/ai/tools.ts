// The assistant's tools: one per edit operation in core/edits.ts. The editor checks every input itself.

import type Anthropic from '@anthropic-ai/sdk';

type Schema = Record<string, unknown>;

const vec = (description: string): Schema => ({
  type: 'array',
  items: { type: 'number' },
  minItems: 3,
  maxItems: 3,
  description,
});
const axis = (description: string): Schema => ({ type: 'string', enum: ['x', 'y', 'z'], description });
const itemList: Schema = { type: 'array', items: { type: 'string' }, description: 'Part ids and/or assembly ids.' };
const options: Schema = {
  type: 'object',
  description: 'Joint settings by name (see the joint list), e.g. {"fastener": "pocket screws"} or {"through": true}. null clears a setting back to its default.',
};

function tool(name: string, description: string, properties: Record<string, Schema>, required: string[] = []): Anthropic.Beta.BetaTool {
  return {
    name,
    description,
    // Inputs stream in as they are written; the editor validates them before anything changes.
    eager_input_streaming: true,
    input_schema: { type: 'object', properties, required },
  };
}

export const TOOLS: Anthropic.Beta.BetaTool[] = [
  tool('describe_project', 'The current project in full: parts with sizes, directions and bounding boxes, joints, assemblies and problems. Use it after several edits to check where things ended up.', {}),
  tool('cut_list', 'The cut list as the user sees it: cut sizes, joinery notes, board feet / sheet use, hardware.', {}),
  tool(
    'add_part',
    'Add one board or panel at a position, in a direction.',
    {
      id: { type: 'string', description: 'Readable id, e.g. "leg-fl". Optional; one is made up if left out.' },
      name: { type: 'string', description: 'Shown in the cut list, e.g. "Leg", "Front apron".' },
      stock: { type: 'string', description: 'Stock id, e.g. "construction-2x2", "s4s-1x4", "sheet-ply-3-4".' },
      length: { type: 'number', description: 'Visible length, inches.' },
      width: { type: 'number', description: 'Visible width, inches. Leave out to use the board\'s width; required for sheet goods.' },
      species: { type: 'string', description: 'Only if different from the project default, e.g. "Oak".' },
      at: vec('Minimum corner of the part\'s bounding box, [x, y, z] in inches.'),
      length_along: axis('World axis the length runs along.'),
      thickness_along: axis('World axis the thickness runs along. The width takes the remaining axis.'),
      assembly: { type: 'string', description: 'Optional: id of an assembly to put the part in.' },
    },
    ['name', 'stock', 'length', 'at', 'length_along', 'thickness_along'],
  ),
  tool(
    'update_part',
    'Change a part. Leave out what stays the same. It keeps its minimum corner unless "at" is given. Parts joined to it by their ends follow.',
    {
      id: { type: 'string' },
      name: { type: 'string' },
      stock: { type: 'string' },
      length: { type: 'number' },
      width: { type: 'number' },
      species: { type: ['string', 'null'], description: 'null goes back to the project default.' },
      at: vec('New minimum corner [x, y, z].'),
      length_along: axis('New direction of the length.'),
      thickness_along: axis('New direction of the thickness.'),
    },
    ['id'],
  ),
  tool('move_items', 'Move parts and/or assemblies by an offset. Joined parts follow; a door moves with its case.', { items: itemList, by: vec('[dx, dy, dz] in inches.') }, ['items', 'by']),
  tool(
    'turn_items',
    'Turn parts and/or assemblies together in 90° steps about the center of everything given.',
    {
      items: itemList,
      axis: axis('Axis to turn about (y turns it like a lazy Susan).'),
      quarter_turns: { type: 'integer', enum: [1, 2, 3, -1, -2, -3], description: 'Positive is counterclockwise looking down the axis toward the origin.' },
    },
    ['items', 'axis', 'quarter_turns'],
  ),
  tool('remove_items', 'Remove parts and/or assemblies (with everything in them) and the joints on those parts.', { items: itemList }, ['items']),
  tool(
    'join_parts',
    'Join two parts that meet. Which ends, edges and faces are involved comes from where they sit, so place them first.',
    {
      a: { type: 'string', description: 'First part id. For T joints, the part whose end goes into the other; for a hinge, the door or lid.' },
      b: { type: 'string', description: 'Second part id. For a hinge, the case part the door hangs on.' },
      type: {
        type: 'string',
        enum: ['butt', 'mortise-tenon', 'dado', 'half-lap-t', 'butt-corner', 'rabbet', 'miter', 'half-lap-corner', 'half-lap-cross', 'groove', 'other', 'hinge'],
      },
      outside: { type: 'string', description: 'butt-corner and rabbet only: id of the part that runs to the outside corner (gets the rabbet).' },
      options,
    },
    ['a', 'b', 'type'],
  ),
  tool('update_joint', 'Change a joint\'s settings.', { id: { type: 'string' }, options }, ['id', 'options']),
  tool('remove_joint', 'Remove a joint.', { id: { type: 'string' } }, ['id']),
  tool('fit_door', 'Size and place a hinged door or lid from its opening (inset: opening minus the reveal; overlay: plus the overlay; lid: the walls under it plus the overhang).', { joint: { type: 'string', description: 'The hinge joint id.' } }, ['joint']),
  tool('group_items', 'Make a named assembly from parts and/or assemblies.', { items: itemList, name: { type: 'string' } }, ['items', 'name']),
  tool('ungroup', 'Dissolve an assembly; its members stay.', { id: { type: 'string' } }, ['id']),
  tool('rename_assembly', 'Rename an assembly.', { id: { type: 'string' }, name: { type: 'string' } }, ['id', 'name']),
  tool(
    'set_project',
    'Set the project name and/or default species per stock category.',
    {
      name: { type: 'string' },
      species: {
        type: 'object',
        properties: { construction: { type: ['string', 'null'] }, s4s: { type: ['string', 'null'] }, sheet: { type: ['string', 'null'] } },
      },
    },
  ),
  tool(
    'start_from_template',
    'Replace the whole project with a template design (see Templates). Only when starting something new.',
    { template: { type: 'string', enum: ['table', 'box'] }, params: { type: 'object', description: 'Template settings; anything left out uses the defaults.' } },
    ['template'],
  ),
];
