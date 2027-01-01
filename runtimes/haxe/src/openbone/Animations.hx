package openbone;

import openbone.AudioDirector;
import openbone.MathUtil;
import openbone.ParticleEmitter;
import openbone.Skeleton;
import openbone.data.Model;

private class Located {
	public var a:Key;
	public var b:Key;
	public var t = 0.0;

	/** Index of a. */
	public var i = 0;

	public function new() {}
}

/** Timeline sampling and application (runtime/animation.ts). */
class Animations {
	static function locate(keys:Array<Key>, time:Float):Located {
		var l = new Located();
		if (time <= keys[0].time) {
			l.a = keys[0];
			return l;
		}
		var last = keys[keys.length - 1];
		if (time >= last.time) {
			l.a = last;
			l.i = keys.length - 1;
			return l;
		}
		var lo = 0, hi = keys.length - 1;
		while (hi - lo > 1) {
			var mid = (lo + hi) >> 1;
			if (keys[mid].time <= time)
				lo = mid;
			else
				hi = mid;
		}
		l.a = keys[lo];
		l.b = keys[hi];
		l.i = lo;
		var span = l.b.time - l.a.time;
		var f = (time - l.a.time) / MathUtil.orOne(span);
		l.t = l.a.curve.apply(f);
		return l;
	}

	static function attachmentName(v:Dynamic):String {
		return v == null ? null : JsNum.str(v);
	}

	static inline function num(v:Dynamic):Float {
		return JsNum.toNumber(v);
	}

	public static function sampleNumber(keys:Array<Key>, time:Float):Float {
		var l = locate(keys, time);
		if (l.b == null || l.a.curve.isStepped())
			return num(l.a.value);
		return MathUtil.lerp(num(l.a.value), num(l.b.value), l.t);
	}

	static function floats(v:Dynamic):Array<Float> {
		return Std.isOfType(v, Array) ? (v : Array<Float>) : [];
	}

	public static function sampleArray(keys:Array<Key>, time:Float):Array<Float> {
		var l = locate(keys, time);
		var av = floats(l.a.value);
		if (l.b == null || l.a.curve.isStepped())
			return av;
		var bv = floats(l.b.value);
		var n = av.length > bv.length ? av.length : bv.length;
		return [
			for (i in 0...n)
				MathUtil.lerp(i < av.length ? av[i] : 0, i < bv.length ? bv[i] : 0, l.t)
		];
	}

	public static function sampleStep(keys:Array<Key>, time:Float):Dynamic {
		return locate(keys, time).a.value;
	}

	/** Local playback time for a total elapsed time. */
	public static function localTime(anim:AnimationData, total:Float, loop:Bool):Float {
		var d = anim.getDuration();
		if (d <= 0)
			return 0;
		if (loop)
			return ((total % d) + d) % d;
		return Math.min(Math.max(total, 0), d);
	}

	/** Pose the skeleton with an animation at local time `time`, mixed over the current pose by `alpha`. */
	public static function apply(sk:Skeleton, anim:AnimationData, time:Float, alpha:Float, ?mixOut:MixOut):Void {
		applyTimelinesChain(sk, anim, anim.timelines, time, alpha, toChain(mixOut));
	}

	/** An animation's timelines split into its bone timelines and the others. */
	public static function splitBoneTimelines(anim:AnimationData):{bones:Array<Timeline>, others:Array<Timeline>} {
		return {bones: [for (tl in anim.timelines) if (tl.target == "bone") tl], others: [for (tl in anim.timelines) if (tl.target != "bone") tl]};
	}

	static final ADD_PROPS = ["x", "y", "rotation", "scaleX", "scaleY", "shearX", "shearY"];

	/**
	 * Add a pose on top of the current one: `poseBones` poses the bones from the setup pose, and each bone's change from
	 * the setup pose (x, y, rotation the short way, scale, shear) times `mix` is added to the pose that was there before.
	 * Inherit modes aren't added: a bone keeps the mode underneath unless `keysInherit` has it and `mix` is at least 0.5.
	 * Used by additive animation tracks and additive sliders.
	 */
	public static function applyAdditive(sk:Skeleton, mix:Float, poseBones:() -> Void, ?keysInherit:Map<String, Bool>):Void {
		if (mix <= 0)
			return;
		var bones = sk.bones;
		var before = [for (b in bones) [for (p in ADD_PROPS) b.get(p)]];
		var inherits = [for (b in bones) b.inherit];
		for (b in bones)
			b.setToSetupPose();
		poseBones();
		for (i in 0...bones.length) {
			var b = bones[i];
			for (k in 0...ADD_PROPS.length) {
				var p = ADD_PROPS[k];
				var d = b.get(p) - b.data.get(p);
				b.set(p, before[i][k] + (p == "rotation" ? MathUtil.wrapDeg(d) : d) * mix);
			}
			if (mix < 0.5 || keysInherit == null || !keysInherit.exists(b.data.id))
				b.inherit = inherits[i];
		}
	}

	/** Whether a `delayed` timeline (with keys) hasn't reached its first key yet. */
	static inline function waiting(tl:Timeline, time:Float):Bool {
		return tl.delayed && time < tl.keys[0].time;
	}

	/** Ids of the bones an animation keys the inherit mode of at `time` (a delayed timeline counts from its first key). */
	public static function inheritKeyed(anim:AnimationData, time:Float):Map<String, Bool> {
		var ids = new Map<String, Bool>();
		for (tl in anim.timelines)
			if (tl.target == "bone" && tl.property == "inherit" && !(tl.keys.length > 0 && waiting(tl, time)))
				ids.set(tl.id, true);
		return ids;
	}

	/** The same, for a member of a chain of cross-fades (see `MixChain`). */
	public static function applyChain(sk:Skeleton, anim:AnimationData, time:Float, alpha:Float, chain:MixChain):Void {
		applyTimelinesChain(sk, anim, anim.timelines, time, alpha, chain);
	}

	static function toChain(m:MixOut):MixChain {
		return m == null ? null : new MixChain([new MixLink(m.into, 1 - m.alpha)], 1);
	}

	/** The lerp weight a chain member applies a blending timeline with (see `MixChain`). */
	public static function chainAlpha(chain:MixChain, tl:Timeline):Float {
		var remaining = 1.0;
		var claimed = 0.0;
		for (link in chain.newer) {
			if (keyedBy(link.animations, tl))
				claimed += remaining * link.weight;
			remaining *= 1 - link.weight;
		}
		var share = remaining * chain.weight;
		var free = 1 - claimed;
		return free > 1e-9 ? Math.min(1, share / free) : 0;
	}

	/** True for timelines whose values blend (a mix fades them); false for the ones that switch at keys. */
	static function blends(tl:Timeline):Bool {
		return switch (tl.target) {
			case "bone": tl.property != "inherit";
			case "slot": tl.property == "color" || tl.property == "dark";
			case "ik": tl.property != "bend" && tl.property != "stretch" && tl.property != "compress";
			case "transform" | "path" | "physics" | "deform": true;
			case "particles": tl.property == "rate";
			default: false;
		}
	}

	/**
	 * Whether any of `anims` has a keyed timeline for the same value as `tl` (same target, id, property and attachment).
	 * `delayed` timelines don't count: they may not have started, so the value under them has to fade by itself.
	 */
	public static function keyedBy(anims:Array<AnimationData>, tl:Timeline):Bool {
		for (a in anims)
			for (o in a.timelines)
				if (o.keys.length > 0 && !o.delayed && o.target == tl.target && o.id == tl.id && o.property == tl.property
					&& o.attachment == tl.attachment)
					return true;
		return false;
	}

	public static function applyTimelines(sk:Skeleton, anim:AnimationData, timelines:Array<Timeline>, time:Float, full:Float, ?mixOut:MixOut):Void {
		applyTimelinesChain(sk, anim, timelines, time, full, toChain(mixOut));
	}

	/** Apply `timelines` at weight `full`; with `chain` (may be null), as a member of a chain of cross-fades. */
	public static function applyTimelinesChain(sk:Skeleton, anim:AnimationData, timelines:Array<Timeline>, time:Float, full:Float, chain:MixChain):Void {
		if (full <= 0)
			return;
		// Switches (attachments, inherit modes, IK steps) follow the fade's own weight: they change at its halfway point.
		var own = chain != null ? full * chain.weight : full;
		// Sequences follow the dominant animation's time.
		if (own >= 0.5 || sk.animationTime == null)
			sk.animationTime = time;
		// Draw order folders apply after the skeleton-wide draw order, which would otherwise replace them.
		var folders:Array<Timeline> = null;
		var folderOrders:Array<Array<String>> = null;
		for (tl in timelines) {
			if (tl.keys.length == 0 || waiting(tl, time))
				continue;
			var alpha = chain != null && blends(tl) ? full * chainAlpha(chain, tl) : own;
			if (alpha <= 0)
				continue;
			switch (tl.target) {
				case "bone":
					var bone = sk.boneById(tl.id);
					if (bone == null)
						continue;
					if (tl.property == "inherit") {
						if (alpha >= 0.5)
							bone.inherit = Inherit.parse(JsNum.str(sampleStep(tl.keys, time)));
						continue;
					}
					var v = sampleNumber(tl.keys, time);
					var prop = tl.property;
					var cur = bone.get(prop);
					bone.set(prop, alpha >= 1 ? v : prop == "rotation" ? MathUtil.lerpAngle(cur, v, alpha) : MathUtil.lerp(cur, v, alpha));
				case "slot":
					var slot = sk.slotById(tl.id);
					if (slot == null)
						continue;
					if (tl.property == "color" || tl.property == "dark") {
						var l = locate(tl.keys, time);
						var ca = MathUtil.parseHex(l.a.value);
						var v = l.b == null || l.a.curve.isStepped() ? ca : MathUtil.lerpColor(ca, MathUtil.parseHex(l.b.value), l.t);
						if (tl.property == "color")
							slot.color = alpha >= 1 ? v : MathUtil.lerpColor(slot.color, v, alpha);
						else
							slot.dark = alpha >= 1 ? v : MathUtil.lerpColor(slot.dark != null ? slot.dark : [0, 0, 0, 1], v, alpha);
					} else if (alpha >= 0.5) {
						// A key with `fade` fades from the attachment before it (the previous key's, or what the slot showed
						// for the first key) over `fade` seconds from the key's time. Before a first key with a fade, the slot
						// keeps what it shows.
						var l = locate(tl.keys, time);
						var a = l.a;
						if (l.i == 0 && time < a.time && a.fade > 0)
							continue;
						var from = l.i > 0 ? attachmentName(tl.keys[l.i - 1].value) : slot.attachmentName;
						slot.attachmentName = attachmentName(a.value);
						if (a.fade > 0 && time >= a.time && time < a.time + a.fade && from != slot.attachmentName) {
							slot.fadeFrom = from;
							slot.fadeProgress = (time - a.time) / a.fade;
						} else {
							slot.fadeFrom = null;
							slot.fadeProgress = 1;
						}
					}
				case "ik" | "transform" | "path" | "physics":
					var values = sk.constraintValues.get(tl.id);
					if (values == null)
						continue;
					var prop = tl.property;
					if (tl.target == "ik" && (prop == "bend" || prop == "stretch" || prop == "compress")) {
						if (alpha >= 0.5)
							values.put(prop, num(sampleStep(tl.keys, time)));
					} else
						values.put(prop, MathUtil.lerp(values.getOr(prop, 0), sampleNumber(tl.keys, time), alpha));
				case "particles":
					var slot = sk.slotById(tl.id);
					if (slot == null)
						continue;
					var cur = sk.particleValues.get(tl.id);
					if (cur == null)
						cur = new ParticleValues();
					if (tl.property == "emitting") {
						if (alpha >= 0.5) {
							var v:Dynamic = sampleStep(tl.keys, time);
							cur.emitting = v == null ? null : JsNum.truthy(v);
						}
					} else {
						var att = sk.getAttachment(slot);
						var base:Float = cur.rate != null ? (cur.rate : Float) : Std.isOfType(att, ParticlesAttachment) ? (cast att : ParticlesAttachment).rate : 0;
						cur.rate = MathUtil.lerp(base, sampleNumber(tl.keys, time), alpha);
					}
					sk.particleValues.set(tl.id, cur);
				case "deform":
					var slot = sk.slotById(tl.id);
					if (slot == null)
						continue;
					var v = sampleArray(tl.keys, time);
					var into = tl.perInfluence ? slot.deformInfluences : slot.deform;
					var other = tl.perInfluence ? slot.deform : slot.deformInfluences;
					var cur = into.get(tl.attachment);
					var out:Array<Float>;
					if (cur != null && alpha < 1)
						out = [for (i in 0...v.length) MathUtil.lerp(i < cur.length ? cur[i] : 0, v[i], alpha)];
					else if (alpha < 1)
						out = [for (i in 0...v.length) v[i] * alpha];
					else
						out = v.copy();
					into.set(tl.attachment, out);
					// Offsets of the other layout are replaced too: they ease out by what this timeline takes.
					var rest = other.get(tl.attachment);
					if (rest != null) {
						if (alpha >= 1)
							other.remove(tl.attachment);
						else
							other.set(tl.attachment, [for (x in rest) x * (1 - alpha)]);
					}
				case "sequence":
					var slot = sk.slotById(tl.id);
					if (slot == null)
						continue;
					if (alpha >= 0.5)
						slot.sequenceFrames.set(tl.attachment, sampleNumber(tl.keys, time));
				case "skin":
					// Switches like attachments: the stronger side of a mix wins.
					if (alpha >= 0.5) {
						var v:Dynamic = sampleStep(tl.keys, time);
						sk.applySkinKey(Std.isOfType(v, String) ? (v : String) : null);
					}
				case "drawOrder":
					if (alpha < 0.5)
						continue;
					var ov:Dynamic = sampleStep(tl.keys, time);
					var order:Array<String> = Std.isOfType(ov, Array) ? (ov : Array<String>) : [];
					if (tl.slots != null) {
						if (folders == null) {
							folders = [];
							folderOrders = [];
						}
						folders.push(tl);
						folderOrders.push(order);
						continue;
					}
					var listed:Array<Slot> = [];
					for (id in order) {
						var s = id == null ? null : sk.slotById(id);
						if (s != null)
							listed.push(s);
					}
					var out:Array<Slot> = [for (i in 0...sk.slots.length) null];
					for (i in 0...out.length)
						if (listed.indexOf(sk.slots[i]) < 0)
							out[i] = sk.slots[i];
					var next = 0;
					var i = 0;
					while (i < out.length && next < listed.length) {
						if (out[i] == null)
							out[i] = listed[next++];
						i++;
					}
					sk.drawOrder = [for (s in out) if (s != null) s];
				default:
			}
		}
		if (folders != null)
			for (i in 0...folders.length)
				applyFolderOrder(sk, folders[i].slots, folderOrders[i]);
	}

	/**
	 * A draw order folder key (docs/runtime-spec.md §5.1): the folder's slots keep the places they hold in the draw order
	 * now and are reordered among them by the skeleton-wide rule (unlisted slots keep their setup place within the
	 * folder, the listed ones fill the rest in the key's order).
	 */
	public static function applyFolderOrder(sk:Skeleton, slots:Array<String>, order:Array<String>):Void {
		var inFolder = new Map<String, Bool>();
		for (id in slots)
			if (id != null)
				inFolder.set(id, true);
		var places:Array<Int> = [];
		for (i in 0...sk.drawOrder.length)
			if (inFolder.exists(sk.drawOrder[i].data.id))
				places.push(i);
		if (places.length < 2)
			return;
		// The folder's slots in setup (document) order.
		var members = [for (p in places) sk.drawOrder[p]];
		haxe.ds.ArraySort.sort(members, (a, b) -> sk.slots.indexOf(a) - sk.slots.indexOf(b));
		var listed:Array<Slot> = [];
		for (id in order) {
			var slot = id == null ? null : sk.slotById(id);
			if (slot != null && inFolder.exists(id) && listed.indexOf(slot) < 0)
				listed.push(slot);
		}
		var out:Array<Slot> = [for (m in members) listed.indexOf(m) >= 0 ? null : m];
		var next = 0;
		var i = 0;
		while (i < out.length && next < listed.length) {
			if (out[i] == null)
				out[i] = listed[next++];
			i++;
		}
		var drawOrder = sk.drawOrder.copy();
		for (k in 0...places.length)
			drawOrder[places[k]] = out[k];
		sk.drawOrder = drawOrder;
	}

	/** Event keys crossed when total time moves from prev (exclusive) to next (inclusive). */
	public static function eventsBetween(doc:OpenBoneDocument, anim:AnimationData, prev:Float, next:Float, loop:Bool):Array<FiredEvent> {
		var out:Array<FiredEvent> = [];
		if (anim.events.length == 0 || next <= prev)
			return out;
		var d = anim.getDuration();
		for (k in anim.events) {
			var ev = doc.eventById(k.event);
			if (ev == null)
				continue;
			if (!loop || d <= 0) {
				if (k.time > prev && k.time <= next)
					out.push(fire(k, ev, anim));
				continue;
			}
			var c = Math.ffloor(prev / d), lastC = Math.ffloor(next / d);
			while (c <= lastC) {
				var at = c * d + k.time;
				if (at > prev && at <= next)
					out.push(fire(k, ev, anim));
				c++;
			}
		}
		return out;
	}

	static function fire(k:EventKey, ev:EventData, anim:AnimationData):FiredEvent {
		return new FiredEvent(ev.name, ev.id, k.time, k.intValue != null ? (k.intValue : Float) : ev.intValue,
			k.floatValue != null ? (k.floatValue : Float) : ev.floatValue, k.stringValue != null ? k.stringValue : ev.stringValue,
			ev.audio != null && ev.audio.length > 0 ? ev.audio : null, ev.volume, anim.name);
	}
}
