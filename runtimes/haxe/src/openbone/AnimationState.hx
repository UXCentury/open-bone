package openbone;

import openbone.AudioDirector;
import openbone.Json;
import openbone.data.Model;

/** An animation playing on a track of an `AnimationState`. */
class TrackEntry {
	static var counter = 0;

	/** Owner id for the sounds this entry starts. */
	public final uid:String;

	public final animation:AnimationData;
	public final loop:Bool;

	/** Total elapsed time (seconds, unwrapped). */
	public var time = 0.0;

	public var prevTime = -1e-6;
	public var speed = 1.0;
	public var alpha = 1.0;
	/** The entry this one is fading in over (which may itself still be fading in over an older one). */
	public var mixingFrom:TrackEntry;

	public var mixTime = 0.0;
	public var mixDuration = 0.0;

	/** How the fade-in weight eases over `mixDuration`: linear or a bezier, like key curves. */
	public var mixCurve:Curve = Curve.LINEAR;

	public var completedLoops = 0.0;

	/**
	 * Add this entry's change from the setup pose on top of the tracks below instead of replacing their pose: bone x, y,
	 * rotation, scale and shear add (times `alpha`); other keys (colours, attachments, constraint values) blend in by
	 * `alpha` as on any track. A fade on the track mixes the additive poses of its entries; this entry's flag decides for
	 * the whole fade.
	 */
	public var additive = false;

	public function new(animation:AnimationData, loop:Bool) {
		this.animation = animation;
		this.loop = loop;
		uid = "entry_" + (++counter);
	}

	public function duration():Float {
		return animation.getDuration();
	}

	public function localTime():Float {
		return Animations.localTime(animation, time, loop);
	}

	public function isComplete():Bool {
		return !loop && time >= duration();
	}

	/** The eased fade-in weight, 0..1 (1 once the fade is over or when there is none). */
	public function mixWeight():Float {
		if (mixingFrom == null)
			return 1;
		var c = mixCurve != null ? mixCurve : Curve.LINEAR;
		// Clamped: an overshooting curve (backOut) mustn't push the mix past either pose.
		return Math.min(1, Math.max(0, c.apply(Math.min(1, mixTime / MathUtil.orOne(mixDuration)))));
	}
}

/** Receives animation state events; override what you need. */
class AnimationStateListener {
	public function new() {}

	public function event(e:FiredEvent, track:Int):Void {}

	public function start(entry:TrackEntry, track:Int):Void {}

	public function complete(entry:TrackEntry, track:Int):Void {}

	public function audio(c:AudioCommand):Void {}
}

private class Queued {
	public final track:Int;
	public final entry:TrackEntry;
	public final delay:Float;
	public final mix:Float;

	public function new(track:Int, entry:TrackEntry, delay:Float, mix:Float) {
		this.track = track;
		this.entry = entry;
		this.delay = delay;
		this.mix = mix;
	}
}

/** Plays animations on numbered tracks with cross-fading; higher tracks layer on top (runtime/animation-state.ts). */
class AnimationState {
	public final skeleton:Skeleton;
	public final tracks:Array<TrackEntry> = [];

	final queue:Array<Queued> = [];

	public var defaultMix = 0.2;

	/** Curve new fades use unless one is given: linear or a bezier. */
	public var defaultMixCurve:Curve = Curve.LINEAR;

	public final audio:AudioDirector;

	/** Interrupted fades kept fading out at most this deep; older ones are dropped. */
	static inline final MAX_MIX_CHAIN = 8;

	final listeners:Array<AnimationStateListener> = [];

	public function new(skeleton:Skeleton) {
		this.skeleton = skeleton;
		audio = new AudioDirector(skeleton.doc, c -> {
			for (l in listeners.copy())
				l.audio(c);
		});
	}

	public function addListener(l:AnimationStateListener):Void {
		listeners.push(l);
	}

	public function removeListener(l:AnimationStateListener):Void {
		listeners.remove(l);
	}

	function endEntry(e:TrackEntry, fade:Float):Void {
		if (e != null)
			audio.stopOwner(e.uid, fade, false);
	}

	function resolve(anim:String):AnimationData {
		var a = skeleton.doc.findAnimation(anim);
		if (a == null)
			throw "Animation \"" + anim + "\" not found";
		return a;
	}

	function get(track:Int):TrackEntry {
		return track < tracks.length ? tracks[track] : null;
	}

	function put(track:Int, e:TrackEntry):Void {
		while (tracks.length <= track)
			tracks.push(null);
		tracks[track] = e;
	}

	/** Play an animation (by id or name) now on a track, mixing from what played there. */
	public function setAnimation(track:Int, anim:String, loop:Bool, ?mix:Float, ?curve:Curve):TrackEntry {
		return setAnimationData(track, resolve(anim), loop, mix != null ? mix : defaultMix, curve);
	}

	static function trimChain(e:TrackEntry):Void {
		var n = e;
		var depth = 1;
		while (n.mixingFrom != null) {
			if (depth >= MAX_MIX_CHAIN) {
				n.mixingFrom = null;
				break;
			}
			depth++;
			n = n.mixingFrom;
		}
	}

	/**
		Play an animation now on a track, fading from what it plays now over `mix` seconds with `curve` (null =
		`defaultMixCurve`). A fade that is still running keeps fading out underneath, so interrupting a fade doesn't pop.
	**/
	public function setAnimationData(track:Int, anim:AnimationData, loop:Bool, mix:Float, ?curve:Curve):TrackEntry {
		var entry = new TrackEntry(anim, loop);
		var cur = get(track);
		endEntry(cur, mix);
		entry.mixCurve = curve != null ? curve : defaultMixCurve;
		if (cur != null && mix > 0) {
			entry.mixingFrom = cur;
			entry.mixDuration = mix;
			trimChain(entry);
		}
		put(track, entry);
		var i = queue.length;
		while (--i >= 0)
			if (queue[i].track == track)
				queue.splice(i, 1);
		for (l in listeners.copy())
			l.start(entry, track);
		return entry;
	}

	/** Queue an animation after the current one completes (non-looping) or after `delay` seconds. */
	public function addAnimation(track:Int, anim:String, loop:Bool, delay:Float):TrackEntry {
		return addAnimationData(track, resolve(anim), loop, delay, defaultMix);
	}

	public function addAnimationData(track:Int, anim:AnimationData, loop:Bool, delay:Float, mix:Float, ?curve:Curve):TrackEntry {
		var entry = new TrackEntry(anim, loop);
		entry.mixCurve = curve != null ? curve : defaultMixCurve;
		if (get(track) == null) {
			put(track, entry);
			for (l in listeners.copy())
				l.start(entry, track);
		} else
			queue.push(new Queued(track, entry, delay, mix));
		return entry;
	}

	public function clearTrack(track:Int):Void {
		endEntry(get(track), 0);
		if (track < tracks.length)
			tracks[track] = null;
	}

	/** Stop every track and every sound. */
	public function clearTracks():Void {
		tracks.resize(0);
		queue.resize(0);
		audio.stopAll(0);
	}

	public function update(dt:Float):Void {
		audio.update(dt);
		for (track in 0...tracks.length) {
			var e = tracks[track];
			if (e == null)
				continue;
			e.prevTime = e.time > 0 ? e.time : Math.min(e.prevTime, e.time);
			e.time += dt * e.speed;
			// Every fade in the chain keeps running; a finished fade lets go of everything under it.
			var n = e;
			while (n != null && n.mixingFrom != null) {
				var from = n.mixingFrom;
				from.prevTime = from.time;
				from.time += dt * from.speed;
				n.mixTime += dt;
				if (n.mixTime >= n.mixDuration)
					n.mixingFrom = null;
				n = n.mixingFrom;
			}
			if (dt > 0) {
				AudioDirector.playAudioKeys(audio, e.animation, e.prevTime, e.time, e.loop, e.uid);
				for (ev in Animations.eventsBetween(skeleton.doc, e.animation, e.prevTime, e.time, e.loop)) {
					if (ev.audio != null) {
						var o = new PlayOptions();
						o.volume = ev.volume;
						o.owner = e.uid;
						o.source = "event:" + ev.name;
						audio.play(ev.audio, o);
					}
					for (l in listeners.copy())
						l.event(ev, track);
				}
			}
			var d = e.duration();
			if (d > 0) {
				var loops = Math.ffloor(e.time / d);
				if (e.loop ? loops > e.completedLoops : e.prevTime < d && e.time >= d) {
					e.completedLoops = loops;
					for (l in listeners.copy())
						l.complete(e, track);
					if (!e.loop)
						endEntry(e, 0);
				}
			}
			var q:Queued = null;
			for (x in queue)
				if (x.track == track) {
					q = x;
					break;
				}
			if (q != null && (q.delay > 0 ? e.time >= q.delay : e.isComplete() || (e.loop && d > 0 && e.time >= d))) {
				queue.remove(q);
				endEntry(e, q.mix);
				q.entry.mixingFrom = e;
				q.entry.mixDuration = q.mix;
				trimChain(q.entry);
				tracks[track] = q.entry;
				for (l in listeners.copy())
					l.start(q.entry, track);
			}
		}
	}

	// ---------------- Playback state ----------------

	static function saveEntry(e:TrackEntry):JObject {
		var o = new JObject();
		o.set("animation", e.animation.id);
		o.set("loop", e.loop);
		o.set("time", e.time);
		o.set("prevTime", e.prevTime);
		o.set("speed", e.speed);
		o.set("alpha", e.alpha);
		o.set("mixTime", e.mixTime);
		o.set("mixDuration", e.mixDuration);
		o.set("mixCurve", PlaybackState.curveToJson(e.mixCurve));
		o.set("completedLoops", e.completedLoops);
		if (e.additive)
			o.set("additive", true);
		o.set("mixingFrom", e.mixingFrom != null ? saveEntry(e.mixingFrom) : null);
		return o;
	}

	function restoreEntry(s:JObject):TrackEntry {
		var id = PlaybackState.getStr(s, "animation");
		var e = new TrackEntry(resolve(id != null ? id : ""), PlaybackState.getBool(s, "loop"));
		e.time = PlaybackState.getNum(s, "time");
		e.prevTime = PlaybackState.getNum(s, "prevTime");
		e.speed = PlaybackState.getNum(s, "speed", 1);
		e.alpha = PlaybackState.getNum(s, "alpha", 1);
		e.mixTime = PlaybackState.getNum(s, "mixTime");
		e.mixDuration = PlaybackState.getNum(s, "mixDuration");
		e.mixCurve = PlaybackState.curveFromJson(s.get("mixCurve"));
		e.completedLoops = PlaybackState.getNum(s, "completedLoops");
		e.additive = PlaybackState.getBool(s, "additive");
		var from:Dynamic = s.get("mixingFrom");
		e.mixingFrom = Std.isOfType(from, JObject) ? restoreEntry(from) : null;
		return e;
	}

	/** A snapshot of the tracks, their fades and the queue (see `PlaybackState`). */
	public function saveState():JObject {
		var o = new JObject();
		o.set("defaultMix", defaultMix);
		o.set("defaultMixCurve", PlaybackState.curveToJson(defaultMixCurve));
		o.set("tracks", [for (e in tracks) (e != null ? saveEntry(e) : null : Dynamic)]);
		o.set("queue", [
			for (q in queue) {
				var x = new JObject();
				x.set("track", q.track);
				x.set("entry", saveEntry(q.entry));
				x.set("delay", q.delay);
				x.set("mix", q.mix);
				(x : Dynamic);
			}
		]);
		return o;
	}

	/** Put back a snapshot from `saveState`. Sounds already playing are left to the host; none are started, and no start events. */
	public function restoreState(st:JObject):Void {
		var ts = [
			for (t in PlaybackState.arr(st.get("tracks")))
				Std.isOfType(t, JObject) ? restoreEntry(t) : null
		];
		var qs = [
			for (q in PlaybackState.arr(st.get("queue"))) {
				var o = PlaybackState.obj(q);
				new Queued(Std.int(PlaybackState.getNum(o, "track")), restoreEntry(PlaybackState.obj(o.get("entry"))), PlaybackState.getNum(o, "delay"),
					PlaybackState.getNum(o, "mix"));
			}
		];
		defaultMix = PlaybackState.getNum(st, "defaultMix", 0.2);
		defaultMixCurve = PlaybackState.curveFromJson(st.get("defaultMixCurve"));
		tracks.resize(0);
		for (t in ts)
			tracks.push(t);
		queue.resize(0);
		for (q in qs)
			queue.push(q);
	}

	public function apply():Void {
		applyTo(skeleton);
	}

	public function applyTo(sk:Skeleton):Void {
		for (e in tracks) {
			if (e == null)
				continue;
			// The chain of fades, newest first; applied oldest first, each over the ones before it (see MixChain).
			var chain:Array<TrackEntry> = [];
			var n = e;
			while (n != null) {
				chain.push(n);
				n = n.mixingFrom;
			}
			if (!e.additive) {
				play(sk, e, chain, 0, e.alpha);
				continue;
			}
			// Additive: the chain poses the bones from the setup pose and that change is added; the rest blends by alpha.
			var inherit = new Map<String, Bool>();
			for (c in chain)
				for (id in Animations.inheritKeyed(c.animation, c.localTime()).keys())
					inherit.set(id, true);
			Animations.applyAdditive(sk, e.alpha, () -> play(sk, e, chain, 1, 1), inherit);
			play(sk, e, chain, 2, e.alpha);
		}
	}

	/** Apply a track's chain of fades; part: 0 = every timeline, 1 = bone timelines only, 2 = the others. */
	static function play(sk:Skeleton, e:TrackEntry, chain:Array<TrackEntry>, part:Int, alpha:Float):Void {
		function timelines(a:AnimationData):Array<Timeline> {
			if (part == 0)
				return a.timelines;
			var p = Animations.splitBoneTimelines(a);
			return part == 1 ? p.bones : p.others;
		}
		if (chain.length == 1) {
			Animations.applyTimelinesChain(sk, e.animation, timelines(e.animation), e.localTime(), alpha, null);
			return;
		}
		var links = [for (c in chain) new MixLink([c.animation], c.mixWeight())];
		var i = chain.length;
		while (--i >= 0)
			Animations.applyTimelinesChain(sk, chain[i].animation, timelines(chain[i].animation), chain[i].localTime(), alpha,
				new MixChain(links.slice(0, i), links[i].weight));
	}
}
