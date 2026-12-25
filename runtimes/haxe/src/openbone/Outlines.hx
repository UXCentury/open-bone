package openbone;

import openbone.DrawItem;
import openbone.data.Model;

/** An outline attachment met while building the draw list: it covers items `from` up to `to`. */
class ActiveOutline {
	public final slot:Slot;
	public final att:OutlineAttachment;
	public final fade:Float;
	public final from:Int;

	/** One past the last covered item; -1 while its end slot hasn't been drawn. */
	public var to = -1;

	public function new(slot:Slot, att:OutlineAttachment, fade:Float, from:Int) {
		this.slot = slot;
		this.att = att;
		this.fade = fade;
		this.from = from;
	}
}

/** Outlines and glows: flat-coloured, moved copies of the items an outline attachment covers (docs/runtime-spec.md §8.4). */
class Outlines {
	/** Vertices in one outline item at most (unless a single copy has more). */
	static inline final MAX_VERTICES = 16384;

	static function ring(o:Array<Float>, radius:Float, n:Int, start:Float) {
		for (i in 0...n) {
			var a = 2 * Math.PI * ((i + start) / n);
			o.push(Math.cos(a) * radius);
			o.push(Math.sin(a) * radius);
		}
	}

	/** The draw list with every outline's copies put behind the items it covers, at the outline slot's place. */
	public static function insert(items:Array<DrawItem>, outlines:Array<ActiveOutline>):Array<DrawItem> {
		var out:Array<DrawItem> = [];
		var done = 0;
		for (o in outlines) {
			while (done < o.from)
				out.push(items[done++]);
			var m = o.slot.bone.world;
			var scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
			var width = Math.max(0, o.att.width) * scale;
			var glow = Math.max(0, o.att.glow) * scale;
			var to = o.to < 0 ? items.length : o.to;
			for (pass in 0...2) {
				if (!((pass == 1 ? width : glow) > 0))
					continue;
				var hex = pass == 1 || o.att.glowColor == null || o.att.glowColor.length == 0 ? o.att.color : o.att.glowColor;
				var c = MathUtil.mulColor(o.slot.color, MathUtil.parseHex(hex));
				for (i in o.from...to) {
					var it = items[i];
					if (it.blend != "normal" || it.particleLook != null || it.text != null || !(it.color[3] > 0) || it.indices.length == 0)
						continue;
					if (o.att.slots != null && o.att.slots.indexOf(it.slot.data.id) < 0)
						continue;
					// A shape's own stroke reaches past its edge: start from there.
					var w = width + (it.stroke != null && it.stroke.width > 0 && it.stroke.color[3] > 0 ? it.stroke.width / 2 : 0);
					var a = c[3] * o.fade * it.color[3];
					var offsets:Array<Float> = [];
					if (pass == 1) {
						ring(offsets, w, 16, 0);
						ring(offsets, w / 2, 8, 0.5);
						copies(o, it, offsets, c, a >= 1 ? 1 : 1 - Math.pow(1 - a, 1 / 5), out);
					} else {
						for (k in 1...5)
							ring(offsets, w + glow * k / 4, 12, k % 2 == 1 ? 0 : 0.5);
						copies(o, it, offsets, c, 1 - Math.pow(1 - 0.8 * Math.min(1, a), 1 / 24), out);
					}
				}
			}
		}
		while (done < items.length)
			out.push(items[done++]);
		return out;
	}

	/** Light and dark colour equal: only the picture's shape shows, in that colour. */
	static function copies(o:ActiveOutline, it:DrawItem, offsets:Array<Float>, rgb:Array<Float>, alpha:Float, out:Array<DrawItem>) {
		if (!(alpha > 0))
			return;
		var n = it.vertices.length;
		var half = n >> 1;
		var count = offsets.length >> 1;
		var per = Std.int(Math.max(1, Math.floor(MAX_VERTICES / half)));
		var start = 0;
		while (start < count) {
			var k = per < count - start ? per : count - start;
			var d = new DrawItem();
			d.slot = o.slot;
			d.attachment = o.att;
			d.image = it.image;
			d.texture = it.texture;
			d.textureRect = it.textureRect;
			d.vertices = [];
			d.uvs = [];
			d.indices = [];
			for (c in 0...k) {
				var dx = offsets[(start + c) * 2];
				var dy = offsets[(start + c) * 2 + 1];
				for (i in 0...half) {
					d.vertices.push(JsNum.f32(it.vertices[i * 2] + dx));
					d.vertices.push(JsNum.f32(it.vertices[i * 2 + 1] + dy));
				}
				for (i in 0...n)
					d.uvs.push(it.uvs[i]);
				for (i in it.indices)
					d.indices.push(i + c * half);
			}
			d.color = [rgb[0], rgb[1], rgb[2], alpha];
			d.dark = [rgb[0], rgb[1], rgb[2], 1];
			d.blend = o.slot.data.blend;
			d.clip = it.clip;
			out.push(d);
			start += per;
		}
	}
}
