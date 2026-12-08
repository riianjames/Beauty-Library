const rows = [
  ['Velvet Rouge · Daylight Tutorial','Tutorial','Makeup','Color in Motion','VR-402','Application','Red lipstick application on medium-toned skin in soft natural window light.',5.5,14.75],
  ['Skin Veil · Studio Demonstration','Demo','Makeup','Bare Canvas','SV-201','Close-up','Close-up of foundation blended with a brush in natural lighting.',8,18.25],
  ['Rose Tint · Color in Motion','Ad','Makeup','Color in Motion','RT-012','Packshot','Pink lipstick tube rotates against a rose-colored studio backdrop.',3,10.5],
  ['Dew Drop · Morning Routine','Tutorial','Skincare','Daily Rituals','DD-014','Application','Hydrating facial serum pressed into skin beside a bright window.',11,21],
  ['Golden Hour · Glow Study','Before/after','Skincare','Daily Rituals','GH-220','Close-up','Close-up of a glowing cheek before and after moisturizer application.',4,12.5],
  ['Silk Rinse · Wash Day','Demo','Haircare','Daily Rituals','SR-004','Packshot','Lavender shampoo bottle shown against a soft purple studio background.',7,16]
];

export const demos = rows.map(([title, format, category, campaign, sku, attribute, evidence, start, end], i) => ({
  id: 'demo-' + (i + 1), title, duration: 30, fps: 24,
  thumb: '/demo/' + (i + 1) + '.jpg', playback: '/demo/' + (i + 1) + '.mp4',
  format, category, campaign, skus: [sku], attributes: [attribute],
  evidence: [{ start, end, observation: evidence, source: 'Demo annotation', confidence: 'Fixture' }],
  moments: [{start, end, observation: evidence}, ...(i === 0 ?
    [{start: 19, end: 24, observation: 'A red lipstick product packshot closes the tutorial.'}] : [])]
}));
