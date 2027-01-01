import openbone.Animations;
import openbone.AudioDirector;
import openbone.Earcut;
import openbone.JsNum;
import openbone.Json;
import openbone.MathUtil;
import openbone.OpenBoneInstance;
import openbone.ParticleEmitter;
import openbone.Template;
import openbone.data.DocumentLoader;
import openbone.data.Model;
import openbone.AnimationState;
import openbone.Bone;
import openbone.Skeleton;
import openbone.PlaybackState;
import openbone.SkeletonBounds;

/** Porting traps from docs/runtime-spec.md §12 that the suite only covers indirectly. Run from runtimes/haxe. */
class UnitTest {
	static var checks = 0;
	static var failures:Array<String> = [];

	static function main() {
		jsNumberStrings();
		templates();
		rngMatchesMulberry32();
		earcutSquareAndConcave();
		angles();
		binaryDocumentsDecodeLikeTypeScript();
		documentFonts();
		textureFilter();
		setMuteOverridesTheDocumentMix();
		crossFadeChains();
		easedCrossFades();
		meshVertexColors();
		skinKeysAndFades();
		playbackState();
		atlasPerSkin();
		drawOrderFolders();
		boundingCircles();
		nestedSkeletons();
		versionCheck();
		additiveTracks();
		skinSets();
		unevenIk();
		for (f in failures)
			Platform.println("  FAIL " + f);
		Platform.println("Haxe (" + Platform.target() + ") unit tests: " + (checks - failures.length) + "/" + checks + " passed");
		Platform.exit(failures.length > 0 ? 1 : 0);
	}

	static function eq(what:String, got:Dynamic, want:Dynamic):Void {
		checks++;
		var same = got == want || (JsNum.isNum(got) && JsNum.isNum(want) && (got : Float) == (want : Float));
		if (!same)
			failures.push(what + ": got " + Std.string(got) + " expected " + Std.string(want));
	}

	static function near(what:String, got:Float, want:Float, tol = 1e-6):Void {
		checks++;
		if (!(Math.abs(got - want) <= tol))
			failures.push(what + ": got " + got + " expected " + want);
	}

	static function ok(what:String, cond:Bool):Void {
		checks++;
		if (!cond)
			failures.push(what);
	}

	// Three poses of bone "b" (x = -100, 0, +100, rotation 0/90/180; "a" also keys only-a's y = 50), and a state machine
	// "sm" whose number input "to" jumps between them with 1 s transitions eased by EASE (packages/runtime/test/mix-chain.test.ts).
	static final POSES = "{\"format\":\"openbone\",\"version\":1,\"name\":\"poses\",\"width\":800,\"height\":600,\"originX\":400,\"originY\":450,\"background\":null,\"fps\":30,\"images\":[],\"skeleton\":{\"bones\":[{\"id\":\"bone_cqsqj01\",\"name\":\"root\",\"parent\":null,\"length\":0,\"x\":0,\"y\":0,\"rotation\":0,\"scaleX\":1,\"scaleY\":1,\"shearX\":0,\"shearY\":0,\"inherit\":\"normal\"},{\"id\":\"bone_ie6ff02\",\"name\":\"b\",\"parent\":\"bone_cqsqj01\",\"length\":50,\"x\":0,\"y\":0,\"rotation\":0,\"scaleX\":1,\"scaleY\":1,\"shearX\":0,\"shearY\":0,\"inherit\":\"normal\"},{\"id\":\"bone_1llb503\",\"name\":\"only-a\",\"parent\":\"bone_cqsqj01\",\"length\":50,\"x\":0,\"y\":0,\"rotation\":0,\"scaleX\":1,\"scaleY\":1,\"shearX\":0,\"shearY\":0,\"inherit\":\"normal\"}],\"slots\":[],\"skins\":[{\"id\":\"skin_default\",\"name\":\"default\",\"attachments\":{}}],\"ik\":[],\"transform\":[],\"path\":[],\"physics\":[]},\"events\":[],\"animations\":[{\"id\":\"anim_jbde804\",\"name\":\"a\",\"duration\":1,\"timelines\":[{\"target\":\"bone\",\"id\":\"bone_ie6ff02\",\"property\":\"x\",\"keys\":[{\"time\":0,\"value\":-100,\"curve\":\"linear\"}]},{\"target\":\"bone\",\"id\":\"bone_ie6ff02\",\"property\":\"rotation\",\"keys\":[{\"time\":0,\"value\":0,\"curve\":\"linear\"}]},{\"target\":\"bone\",\"id\":\"bone_1llb503\",\"property\":\"y\",\"keys\":[{\"time\":0,\"value\":50,\"curve\":\"linear\"}]}],\"events\":[]},{\"id\":\"anim_040j605\",\"name\":\"b\",\"duration\":1,\"timelines\":[{\"target\":\"bone\",\"id\":\"bone_ie6ff02\",\"property\":\"x\",\"keys\":[{\"time\":0,\"value\":0,\"curve\":\"linear\"}]},{\"target\":\"bone\",\"id\":\"bone_ie6ff02\",\"property\":\"rotation\",\"keys\":[{\"time\":0,\"value\":90,\"curve\":\"linear\"}]}],\"events\":[]},{\"id\":\"anim_9sgkc06\",\"name\":\"c\",\"duration\":1,\"timelines\":[{\"target\":\"bone\",\"id\":\"bone_ie6ff02\",\"property\":\"x\",\"keys\":[{\"time\":0,\"value\":100,\"curve\":\"linear\"}]},{\"target\":\"bone\",\"id\":\"bone_ie6ff02\",\"property\":\"rotation\",\"keys\":[{\"time\":0,\"value\":180,\"curve\":\"linear\"}]}],\"events\":[]}],\"stateMachines\":[{\"id\":\"sm_ugkpm07\",\"name\":\"sm\",\"inputs\":[{\"id\":\"in_zcbmo08\",\"name\":\"to\",\"type\":\"number\",\"default\":0}],\"bindings\":[],\"layers\":[{\"id\":\"sm_ugkpm07_layer1\",\"name\":\"Layer 1\",\"entry\":\"st_7bcny09\",\"states\":[{\"id\":\"st_7bcny09\",\"name\":\"a\",\"type\":\"animation\",\"animation\":\"anim_jbde804\",\"loop\":true,\"speed\":1,\"x\":160,\"y\":80},{\"id\":\"st_upqjp0a\",\"name\":\"b\",\"type\":\"animation\",\"animation\":\"anim_040j605\",\"loop\":true,\"speed\":1,\"x\":340,\"y\":80},{\"id\":\"st_fmear0b\",\"name\":\"c\",\"type\":\"animation\",\"animation\":\"anim_9sgkc06\",\"loop\":true,\"speed\":1,\"x\":520,\"y\":80}],\"transitions\":[{\"id\":\"tr_it4xt0c\",\"from\":\"@any\",\"to\":\"st_7bcny09\",\"conditions\":[{\"input\":\"in_zcbmo08\",\"op\":\"==\",\"value\":0}],\"duration\":1,\"curve\":[0.42,0,0.58,1],\"exitTime\":null},{\"id\":\"tr_ospby0d\",\"from\":\"@any\",\"to\":\"st_upqjp0a\",\"conditions\":[{\"input\":\"in_zcbmo08\",\"op\":\"==\",\"value\":1}],\"duration\":1,\"curve\":[0.42,0,0.58,1],\"exitTime\":null},{\"id\":\"tr_j3wnv0e\",\"from\":\"@any\",\"to\":\"st_fmear0b\",\"conditions\":[{\"input\":\"in_zcbmo08\",\"op\":\"==\",\"value\":2}],\"duration\":1,\"curve\":[0.42,0,0.58,1],\"exitTime\":null}]}],\"listeners\":[],\"scripts\":[]}],\"scripts\":[]}";
	static final EASE = Curve.makeBezier(0.42, 0, 0.58, 1);

	static function poses(eased:Bool):OpenBoneDocument {
		return DocumentLoader.fromJson(eased ? POSES : StringTools.replace(POSES, "\"curve\":[0.42,0,0.58,1],", ""));
	}

	static function posed(sk:Skeleton, st:AnimationState, bone:String, prop:Bone->Float):Float {
		sk.setToSetupPose();
		st.apply();
		return prop(sk.findBone(bone));
	}

	static function crossFadeChains() {
		// AnimationState: a -> b interrupted half-way by c doesn't jump.
		var sk = new Skeleton(poses(false));
		var st = new AnimationState(sk);
		var anim = sk.doc.findAnimation;
		st.setAnimationData(0, anim("a"), true, 0);
		st.update(0.1);
		st.setAnimationData(0, anim("b"), true, 1);
		st.update(0.5);
		var x = posed(sk, st, "b", b -> b.x), y = posed(sk, st, "only-a", b -> b.y);
		near("chain: a->b half-way x", x, -50);
		near("chain: a->b half-way only-a y", y, 25);
		st.setAnimationData(0, anim("c"), true, 1);
		near("chain: interrupting doesn't move x", posed(sk, st, "b", b -> b.x), x);
		near("chain: interrupting doesn't move y", posed(sk, st, "only-a", b -> b.y), y);
		st.update(0.25); // c at 0.25, a -> b at 0.75: x = 0.75 * (0.75 * 0 + 0.25 * -100) + 0.25 * 100
		near("chain: c at 0.25 over a->b at 0.75", posed(sk, st, "b", b -> b.x), 6.25);
		near("chain: only-a's share", posed(sk, st, "only-a", b -> b.y), 9.375);
		st.update(1);
		near("chain: c's fade over", posed(sk, st, "b", b -> b.x), 100);
		near("chain: only-a back to setup", posed(sk, st, "only-a", b -> b.y), 0);
		ok("chain: released after the fade", st.tracks[0].mixingFrom == null);

		// An uninterrupted fade is the plain cross-fade it always was.
		sk = new Skeleton(poses(false));
		st = new AnimationState(sk);
		st.setAnimationData(0, sk.doc.findAnimation("a"), true, 0);
		st.update(0.1);
		st.setAnimationData(0, sk.doc.findAnimation("c"), true, 1);
		st.update(0.3);
		near("plain fade x", posed(sk, st, "b", b -> b.x), -100 + 200 * 0.3);
		near("plain fade rotation", posed(sk, st, "b", b -> b.rotation), 180 * 0.3);

		// A state machine interrupted mid-fade moves smoothly.
		var inst = new OpenBoneInstance(poses(false));
		var sm = inst.useStateMachine("sm");
		var dt = 1.0 / 120;
		inst.advance(dt);
		sm.setInput("to", 1.0);
		for (i in 0...60)
			inst.advance(dt);
		sm.setInput("to", 2.0);
		var prev = inst.skeleton.findBone("b").x, maxJump = 0.0;
		for (i in 0...180) {
			inst.advance(dt);
			var bx = inst.skeleton.findBone("b").x;
			maxJump = Math.max(maxJump, Math.abs(bx - prev));
			prev = bx;
		}
		ok("state machine chain: jump of " + maxJump, maxJump < 2.5);
		near("state machine chain settles on c", prev, 100);
	}

	static function easedCrossFades() {
		// AnimationState: the fade weight follows the curve.
		var sk = new Skeleton(poses(false));
		var st = new AnimationState(sk);
		st.setAnimationData(0, sk.doc.findAnimation("a"), true, 0);
		st.update(0.1);
		var e = st.setAnimationData(0, sk.doc.findAnimation("c"), true, 1, EASE);
		ok("eased: mixCurve kept", e.mixCurve == EASE);
		st.update(0.25);
		near("eased AnimationState fade", posed(sk, st, "b", b -> b.x), -100 + 200 * EASE.apply(0.25));

		// A transition's curve eases the state machine's fade.
		var inst = new OpenBoneInstance(poses(true));
		var sm = inst.useStateMachine("sm");
		inst.advance(0);
		sm.setInput("to", 2.0);
		inst.advance(0);
		inst.advance(0.25);
		near("eased transition", inst.skeleton.findBone("b").x, -100 + 200 * EASE.apply(0.25));

		// An overshooting curve is clamped to the two poses.
		sk = new Skeleton(poses(false));
		st = new AnimationState(sk);
		st.setAnimationData(0, sk.doc.findAnimation("a"), true, 0);
		st.update(0.1);
		st.setAnimationData(0, sk.doc.findAnimation("c"), true, 1, Curve.makeBezier(0.34, 1.56, 0.64, 1));
		st.update(0.6);
		ok("overshooting curve clamped", posed(sk, st, "b", b -> b.x) <= 100 + 1e-9);
	}

	// Slot "a" (#ff8040) holds a mesh (#ffffff80) with three vertex colours; slot "b" a mesh with two for three vertices.
	static final VERTEX_COLORS = "{\"format\":\"openbone\",\"version\":1,\"name\":\"vc\",\"width\":100,\"height\":100,\"originX\":0,\"originY\":0,\"background\":null,\"fps\":30,\"images\":[{\"id\":\"img\",\"name\":\"img\",\"src\":\"\",\"width\":10,\"height\":10}],\"skeleton\":{\"bones\":[{\"id\":\"b\",\"name\":\"root\",\"parent\":null,\"length\":0,\"x\":0,\"y\":0,\"rotation\":0,\"scaleX\":1,\"scaleY\":1,\"shearX\":0,\"shearY\":0,\"inherit\":\"normal\"}],\"slots\":[{\"id\":\"s1\",\"name\":\"a\",\"bone\":\"b\",\"color\":\"#ff8040\",\"attachment\":\"m\",\"blend\":\"normal\"},{\"id\":\"s2\",\"name\":\"b\",\"bone\":\"b\",\"color\":\"#ffffff\",\"attachment\":\"m\",\"blend\":\"normal\"}],\"skins\":[{\"id\":\"skin_default\",\"name\":\"default\",\"attachments\":{\"s1\":{\"m\":{\"type\":\"mesh\",\"name\":\"m\",\"image\":\"img\",\"vertices\":[0,0,10,0,0,10],\"uvs\":[0,0,1,0,0,1],\"triangles\":[0,1,2],\"hull\":3,\"color\":\"#ffffff80\",\"colors\":[\"#f00\",\"#00ff0080\",\"#0000ffff\"]}},\"s2\":{\"m\":{\"type\":\"mesh\",\"name\":\"m\",\"image\":\"img\",\"vertices\":[0,0,10,0,0,10],\"uvs\":[0,0,1,0,0,1],\"triangles\":[0,1,2],\"hull\":3,\"color\":\"#ffffff\",\"colors\":[\"#f00\",\"#0f0\"]}}}}],\"ik\":[],\"transform\":[],\"path\":[],\"physics\":[]},\"events\":[],\"animations\":[],\"stateMachines\":[],\"scripts\":[]}";

	static function meshVertexColors() {
		// Parsed per vertex and multiplied by the slot × attachment tint; a wrong count is ignored.
		var doc = DocumentLoader.fromJson(VERTEX_COLORS);
		var mesh:MeshAttachment = cast doc.defaultSkin().get("s1", "m");
		eq("vertex colours: parsed", mesh.colors.join(","), "#f00,#00ff0080,#0000ffff");
		var sk = new Skeleton(doc);
		sk.updateWorldTransform();
		var items = sk.drawList();
		eq("vertex colours: items", items.length, 2);
		var h = 128 / 255, q = 64 / 255;
		var tint = [1, h, q, h];
		for (k in 0...4)
			near("vertex colours: color " + k, items[0].color[k], tint[k]);
		var want = [1, 0, 0, h, 0, h, 0, h * h, 0, 0, q, h];
		eq("vertex colours: count", items[0].colors == null ? -1 : items[0].colors.length, 12);
		if (items[0].colors != null)
			for (k in 0...12)
				near("vertex colours: colors " + k, items[0].colors[k], want[k]);
		ok("vertex colours: wrong count ignored", items[1].colors == null);
	}

	// Skin keys and attachment fades (mirrors packages/runtime/test/skin-keys-fades.test.ts): a head slot with a region in
	// the default skin and another in skin "armor"; an eyes slot (alpha 128/255) with two regions. Animations: "skins"
	// keys armor then null (and has an unknown timeline target), "fade" fades eyes -> shut at 1 over 0.4 s, "first" has a
	// first key with a fade and a fade to nothing, "appear" fades in from nothing.
	static final SKIN_FADES = "{\"format\":\"openbone\",\"version\":1,\"name\":\"skins\",\"width\":800,\"height\":600,\"originX\":400,\"originY\":450,\"background\":null,\"fps\":30,\"images\":[{\"id\":\"img_face\",\"name\":\"face\",\"src\":\"data:,\",\"width\":20,\"height\":20},{\"id\":\"img_helmet\",\"name\":\"helmet\",\"src\":\"data:,\",\"width\":20,\"height\":20},{\"id\":\"img_eyes\",\"name\":\"eyes\",\"src\":\"data:,\",\"width\":20,\"height\":20},{\"id\":\"img_shut\",\"name\":\"shut\",\"src\":\"data:,\",\"width\":20,\"height\":20}],\"skeleton\":{\"bones\":[{\"id\":\"bone_root\",\"name\":\"root\",\"parent\":null,\"length\":0,\"x\":0,\"y\":0,\"rotation\":0,\"scaleX\":1,\"scaleY\":1,\"shearX\":0,\"shearY\":0,\"inherit\":\"normal\"},{\"id\":\"bone_head\",\"name\":\"head\",\"parent\":\"bone_root\",\"length\":40,\"x\":0,\"y\":0,\"rotation\":0,\"scaleX\":1,\"scaleY\":1,\"shearX\":0,\"shearY\":0,\"inherit\":\"normal\"}],\"slots\":[{\"id\":\"slot_head\",\"name\":\"head\",\"bone\":\"bone_head\",\"color\":\"#ffffff\",\"attachment\":\"head\",\"blend\":\"normal\"},{\"id\":\"slot_eyes\",\"name\":\"eyes\",\"bone\":\"bone_head\",\"color\":\"#ffffff80\",\"attachment\":\"eyes\",\"blend\":\"normal\"}],\"skins\":[{\"id\":\"skin_default\",\"name\":\"default\",\"attachments\":{\"slot_head\":{\"head\":{\"type\":\"region\",\"name\":\"head\",\"image\":\"img_face\",\"x\":0,\"y\":0,\"rotation\":0,\"scaleX\":1,\"scaleY\":1,\"width\":20,\"height\":20,\"color\":\"#ffffff\"}},\"slot_eyes\":{\"eyes\":{\"type\":\"region\",\"name\":\"eyes\",\"image\":\"img_eyes\",\"x\":0,\"y\":0,\"rotation\":0,\"scaleX\":1,\"scaleY\":1,\"width\":20,\"height\":20,\"color\":\"#ffffff\"},\"shut\":{\"type\":\"region\",\"name\":\"shut\",\"image\":\"img_shut\",\"x\":0,\"y\":0,\"rotation\":0,\"scaleX\":1,\"scaleY\":1,\"width\":20,\"height\":20,\"color\":\"#ffffff\"}}}},{\"id\":\"skin_armor\",\"name\":\"armor\",\"attachments\":{\"slot_head\":{\"head\":{\"type\":\"region\",\"name\":\"head\",\"image\":\"img_helmet\",\"x\":0,\"y\":0,\"rotation\":0,\"scaleX\":1,\"scaleY\":1,\"width\":20,\"height\":20,\"color\":\"#ffffff\"}}}}],\"ik\":[],\"transform\":[],\"path\":[],\"physics\":[]},\"events\":[],\"animations\":[{\"id\":\"anim_skins\",\"name\":\"skins\",\"duration\":2,\"timelines\":[{\"target\":\"skin\",\"id\":\"skeleton\",\"property\":\"skin\",\"keys\":[{\"time\":0.5,\"value\":\"skin_armor\",\"curve\":\"linear\"},{\"time\":1,\"value\":null,\"curve\":\"linear\"}]},{\"target\":\"future\",\"id\":\"x\",\"property\":\"y\",\"keys\":[{\"time\":0,\"value\":1}]}],\"events\":[]},{\"id\":\"anim_fade\",\"name\":\"fade\",\"duration\":2,\"timelines\":[{\"target\":\"slot\",\"id\":\"slot_eyes\",\"property\":\"attachment\",\"keys\":[{\"time\":0,\"value\":\"eyes\",\"curve\":\"linear\"},{\"time\":1,\"value\":\"shut\",\"curve\":\"linear\",\"fade\":0.4}]}],\"events\":[]},{\"id\":\"anim_first\",\"name\":\"first\",\"duration\":2,\"timelines\":[{\"target\":\"slot\",\"id\":\"slot_eyes\",\"property\":\"attachment\",\"keys\":[{\"time\":0.5,\"value\":\"shut\",\"curve\":\"linear\",\"fade\":0.5},{\"time\":1.5,\"value\":null,\"curve\":\"linear\",\"fade\":0.2}]}],\"events\":[]},{\"id\":\"anim_appear\",\"name\":\"appear\",\"duration\":2,\"timelines\":[{\"target\":\"slot\",\"id\":\"slot_eyes\",\"property\":\"attachment\",\"keys\":[{\"time\":0,\"value\":null,\"curve\":\"linear\"},{\"time\":1,\"value\":\"shut\",\"curve\":\"linear\",\"fade\":0.4}]}],\"events\":[]}],\"stateMachines\":[],\"scripts\":[]}";

	static function skinKeysAndFades() {
		var doc = DocumentLoader.fromJson(SKIN_FADES);
		var sk = new Skeleton(doc);
		// Pose at t like a frame does: "image:alpha" per eyes item (alphas relative to the slot's 128/255), image for others.
		function pose(anim:Int, t:Float):String {
			sk.setToSetupPose();
			Animations.apply(sk, doc.animations[anim], t, 1);
			sk.updateWorldTransform();
			var out = "";
			for (d in sk.drawList()) {
				var image = (cast d.attachment : RegionAttachment).image;
				out += d.slot.name() == "eyes" ? image + ":" + JsNum.toString(Math.round(d.color[3] * 255 / 128 * 1000) / 1000) + ";" : image + ";";
			}
			return out;
		}
		function skinId()
			return sk.skin == null ? "none" : sk.skin.id;
		// Skin keys: switch at keys, null is the game's skin, and the setup pose puts it back.
		eq("skin key: armor", pose(0, 0.7), "img_helmet;img_eyes:1;");
		eq("skin key: current skin", skinId(), "skin_armor");
		eq("skin key: null", pose(0, 1.2), "img_face;img_eyes:1;");
		pose(0, 0.7);
		sk.setToSetupPose();
		eq("skin key: setup pose", skinId(), "none");
		sk.setSkin("armor");
		eq("skin key: null is the game's skin", pose(0, 1.2), "img_helmet;img_eyes:1;");
		sk.setToSetupPose();
		eq("skin key: setup pose keeps the game's skin", skinId(), "skin_armor");
		sk.setSkin(null);
		// Fades: p = 0.25 old at full and new at 0.5, p = 0.75 the other way round.
		eq("fade: parsed", doc.animations[1].timelines[0].keys[1].fade, 0.4);
		eq("fade: before", pose(1, 0.9), "img_face;img_eyes:1;");
		eq("fade: p=0.25", pose(1, 1.1), "img_face;img_eyes:1;img_shut:0.5;");
		eq("fade: p=0.75", pose(1, 1.3), "img_face;img_eyes:0.5;img_shut:1;");
		eq("fade: after", pose(1, 1.5), "img_face;img_shut:1;");
		near("fade: slot colour untouched", sk.slots[1].color[3], 128 / 255);
		// A first key with a fade: the slot keeps what it shows before it, fades from it, and fades out to nothing (1 - p).
		eq("fade: before a first key", pose(2, 0.2), "img_face;img_eyes:1;");
		eq("fade: from the setup attachment", pose(2, 0.625), "img_face;img_eyes:1;img_shut:0.5;");
		eq("fade: to nothing", pose(2, 1.6), "img_face;img_shut:0.5;");
		eq("fade: done", pose(2, 1.8), "img_face;");
		// Fading in from nothing: only the new side, at p.
		eq("fade in: before", pose(3, 0.9), "img_face;");
		eq("fade in: p=0.25", pose(3, 1.1), "img_face;img_shut:0.25;");
		eq("fade in: after", pose(3, 1.5), "img_face;img_shut:1;");
	}

	/** One frame as text: bone world matrices, then each draw item's slot, attachment, vertices and colour (exact). */
	static function frame(inst:OpenBoneInstance):String {
		var out:Array<Dynamic> = [];
		for (b in inst.skeleton.bones)
			out.push([b.world.a, b.world.b, b.world.c, b.world.d, b.world.x, b.world.y]);
		for (d in inst.drawList()) {
			out.push(d.slot.data.id + "/" + d.attachment.name);
			out.push(d.vertices);
			out.push(d.color);
		}
		return Json.stringify(out);
	}

	static function states(inst:OpenBoneInstance):String {
		var m = inst.stateMachine.activeStates();
		return [for (k in m.keys) k + "=" + m.get(k)].join(",");
	}

	static function throwsWith(what:String, f:() -> Void, part:String):Void {
		var msg:String = null;
		try {
			f();
		} catch (e:Dynamic) {
			msg = Std.string(e);
		}
		ok(what + " (got " + msg + ")", msg != null && msg.indexOf(part) >= 0);
	}

	/** Save at step N, restore / clone, and the next frames match the uninterrupted run (docs/runtime-spec.md §13). */
	static function playbackState() {
		var dt = 1 / 60;
		// Animation (physics + particles): conformance/fixtures/dynamics.obone.
		var doc = DocumentLoader.load(Platform.readBytes("../../conformance/fixtures/dynamics.obone"));
		var a = new OpenBoneInstance(doc);
		a.play("shake", true);
		a.advance(0);
		for (i in 0...45)
			a.advance(dt);
		var saved = a.saveState();
		var text = Json.stringify(saved);
		var b = new OpenBoneInstance(doc);
		b.restoreState(saved);
		var c = a.clone();
		var d = new OpenBoneInstance(doc);
		d.restoreState(text);
		eq("anim: restored pose", frame(b), frame(a));
		eq("anim: JSON round trip", b.saveStateJson(), text);
		eq("anim: JSON text round trip", d.saveStateJson(), text);
		eq("anim: clone round trip", c.saveStateJson(), text);
		ok("anim: has physics", Json.stringify(saved).indexOf("\"origin\"") > 0);
		var same = true, sameClone = true, sameText = true;
		for (i in 0...90) {
			a.advance(dt);
			b.advance(dt);
			c.advance(dt);
			d.advance(dt);
			var fa = frame(a);
			same = same && frame(b) == fa;
			sameClone = sameClone && frame(c) == fa;
			sameText = sameText && frame(d) == fa;
		}
		ok("anim: restored run matches", same);
		ok("anim: clone matches", sameClone);
		ok("anim: restored from text matches", sameText);
		eq("anim: no state machine", (saved.get("stateMachine") : Dynamic), null);

		// State machine (physics + particles + bus mutes): examples/windswept.obone.
		var wdoc = DocumentLoader.load(Platform.readBytes("../../examples/windswept.obone"));
		var w = new OpenBoneInstance(wdoc);
		var sm = w.useStateMachine("scene");
		w.advance(0);
		for (i in 0...80) {
			if (i == 5)
				sm.fire("gust");
			if (i == 20)
				sm.setInput("musicOff", true);
			if (i == 30)
				sm.fire("talk");
			w.advance(dt);
		}
		var ws = w.saveState();
		var wtext = Json.stringify(ws);
		var emitters:JObject = ((ws.get("skeleton") : JObject).get("particles") : JObject).get("emitters");
		ok("sm: has emitters", emitters.keys.length > 0);
		var rngOk = true;
		for (k in emitters.keys) {
			var r:Float = (emitters.get(k) : JObject).get("rng");
			rngOk = rngOk && r >= 0 && r < 4294967296.0 && r == Math.ffloor(r);
		}
		ok("sm: rng is uint32", rngOk);
		var w2 = new OpenBoneInstance(wdoc);
		w2.restoreState(wtext);
		var w3 = w.clone();
		ok("sm: restored machine", w2.stateMachine != null && w2.stateMachine.data.id == sm.data.id);
		eq("sm: music mute restored", w2.isBusMuted("music"), w.isBusMuted("music"));
		eq("sm: restored pose", frame(w2), frame(w));
		eq("sm: JSON round trip", w2.saveStateJson(), wtext);
		eq("sm: clone round trip", w3.saveStateJson(), wtext);
		var smSame = true, smClone = true;
		for (i in 0...90) {
			if (i == 10) {
				for (x in [w, w2, w3])
					x.stateMachine.fire("gulls");
			}
			w.advance(dt);
			w2.advance(dt);
			w3.advance(dt);
			var fw = frame(w);
			smSame = smSame && frame(w2) == fw && states(w2) == states(w);
			smClone = smClone && frame(w3) == fw;
		}
		ok("sm: restored run matches", smSame);
		ok("sm: clone matches", smClone);

		// An animation snapshot stops the machine; a machine snapshot starts it again.
		w2.restoreState(wtext);
		var anim = new OpenBoneInstance(wdoc);
		anim.play("idle", true);
		anim.advance(0.5);
		w2.restoreState(anim.saveState());
		ok("animation snapshot stops the machine", w2.stateMachine == null);
		eq("animation snapshot pose", frame(w2), frame(anim));

		// Errors.
		var v2 = Json.parse(text);
		(v2 : JObject).set("version", 2);
		throwsWith("version 2", () -> new OpenBoneInstance(doc).restoreState(v2), "needs a newer runtime");
		throwsWith("version 2 message", () -> new OpenBoneInstance(doc).restoreState(v2), "Playback state version 2 needs a newer runtime (this one reads version 1)");
		throwsWith("no format", () -> new OpenBoneInstance(doc).restoreState('{"version":1,"skeleton":{}}'), "Not an OpenBone playback state");
		throwsWith("no skeleton", () -> new OpenBoneInstance(doc).restoreState('{"format":"openbone-playback","version":1}'), "Not an OpenBone playback state");
		throwsWith("not JSON", () -> new OpenBoneInstance(doc).restoreState("nope"), "Not an OpenBone playback state");
		var other:JObject = Json.parse(Json.stringify(ws.get("stateMachine")));
		other.set("id", "sm_other");
		throwsWith("machine id mismatch", () -> w.stateMachine.restoreState(other), "Playback state is for state machine \"sm_other\", not \"" + sm.data.id + "\"");

		// The RNG state survives as an unsigned 32-bit value.
		var r = new Rng(-123456789);
		r.next();
		var st = r.getState();
		ok("rng state unsigned", st >= 0 && st < 4294967296.0);
		var r2 = new Rng(0);
		r2.setState(st);
		var seq = true;
		for (i in 0...20)
			seq = seq && r.next() == r2.next();
		ok("rng state restores the sequence", seq);
		r2.setState(4294967295.0);
		eq("rng state max", r2.getState(), 4294967295.0);
	}

	/** Atlas per skin: page.skin, atlas.perSkin and atlasPagesForSkins (docs/runtime-spec.md §8.7). */
	static function atlasPerSkin() {
		var doc = DocumentLoader.fromJson('{"format":"openbone","version":1,"name":"t","width":8,"height":8,"originX":0,"originY":0,"background":null,"fps":30'
			+ ',"images":[],"atlas":{"perSkin":true,"pages":[{"id":"shared","name":"s","src":"s.png","width":8,"height":8},'
			+ '{"id":"pg_red","name":"r","src":"r.png","width":8,"height":8,"skin":"skin_red"},'
			+ '{"id":"pg_blue","name":"b","src":"b.png","width":8,"height":8,"skin":"skin_blue"}],"regions":[]}'
			+ ',"skeleton":{"bones":[],"slots":[],"skins":[{"id":"skin_default","name":"default","attachments":{}},'
			+ '{"id":"skin_red","name":"red","attachments":{}},{"id":"skin_blue","name":"blue","attachments":{}}]},"animations":[],"stateMachines":[]}');
		var ids = (skins:Array<String>) -> [for (p in doc.atlasPagesForSkins(skins)) p.id].join(",");
		eq("perSkin", doc.atlas.perSkin, true);
		eq("page skin", doc.atlas.pages[1].skin, "skin_red");
		eq("shared page skin", doc.atlas.pages[0].skin, null);
		eq("by name", ids(["red"]), "shared,pg_red");
		eq("by id", ids(["skin_blue"]), "shared,pg_blue");
		eq("both, file order", ids(["blue", "skin_red"]), "shared,pg_red,pg_blue");
		eq("null", ids([null]), "shared");
		eq("unknown", ids(["green"]), "shared");
		eq("default skin", ids(["default"]), "shared");
		eq("none", ids([]), "shared");
		eq("not per skin", textureDoc("", "").atlas.perSkin, false);
		eq("not per skin: every page", [for (p in textureDoc("", "").atlasPagesForSkins([])) p.id].join(","), "pg");
	}

	static function names(list:Array<openbone.Slot>):String {
		return [for (s in list) s.name()].join(",");
	}

	/** Draw order folders (docs/runtime-spec.md §5.1, animation.ts:applyFolderOrder). */
	static function drawOrderFolders() {
		var slots = [for (i in 0...5) '{"id":"s$i","name":"s$i","bone":"b","color":"#ffffff","attachment":null,"blend":"normal"}'].join(",");
		var doc = DocumentLoader.fromJson('{"format":"openbone","version":1,"name":"f","width":8,"height":8,"originX":0,"originY":0,"fps":30,"images":[]'
			+ ',"skeleton":{"bones":[{"id":"b","name":"root","parent":null}],"slots":[' + slots + '],"skins":[{"id":"skin_default","name":"default","attachments":{}}]}'
			+ ',"animations":[{"id":"a","name":"a","timelines":[{"target":"drawOrder","id":"f","property":"order","slots":["s1","s2","s3"],"keys":[{"time":0,"value":["s3","s1"]}]},'
			+ '{"target":"drawOrder","id":"skeleton","property":"order","keys":[{"time":0,"value":["s4","s0"]}]}]}],"stateMachines":[]}');
		var sk = new Skeleton(doc);
		sk.setToSetupPose();
		Animations.apply(sk, doc.animations[0], 0, 1);
		eq("folder: applied after the skeleton-wide order", names(sk.drawOrder), "s4,s3,s2,s1,s0");
		var folder = ["s1", "s2", "s3"];
		sk.setToSetupPose();
		Animations.applyFolderOrder(sk, folder, ["s3", "s1"]);
		eq("folder: listed fill the places", names(sk.drawOrder), "s0,s3,s2,s1,s4");
		sk.setToSetupPose();
		Animations.applyFolderOrder(sk, folder, ["s0", "s3", "s3", "nope"]);
		eq("folder: non-members and duplicates skipped", names(sk.drawOrder), "s0,s1,s2,s3,s4");
		sk.drawOrder = [for (i in [3, 0, 1, 4, 2]) sk.slots[i]];
		Animations.applyFolderOrder(sk, folder, ["s2", "s1"]);
		eq("folder: keeps the places it holds now", names(sk.drawOrder), "s2,s0,s1,s4,s3");
		sk.setToSetupPose();
		Animations.applyFolderOrder(sk, ["s1", "missing"], ["s1"]);
		eq("folder: fewer than 2 places", names(sk.drawOrder), "s0,s1,s2,s3,s4");

		// Through animations: conformance/fixtures/foldersAndCircles.obone.
		var fdoc = DocumentLoader.load(Platform.readBytes("../../conformance/fixtures/foldersAndCircles.obone"));
		var dts = [for (tl in fdoc.animations[0].timelines) if (tl.target == "drawOrder") tl];
		eq("folder: parsed slots", dts[1].slots.length, 4);
		eq("folder: skeleton-wide timeline has none", dts[0].slots, null);
		var fk = new Skeleton(fdoc);
		function order(anim:Int, t:Float):String {
			fk.setToSetupPose();
			Animations.apply(fk, fdoc.animations[anim], t, 1);
			return [for (s in fk.drawOrder) s.name()].slice(0, 5).join(",");
		}
		eq("folder only", order(1, 0), "armR,torso,prop,armL,head");
		eq("folder only: one listed slot stays in its place", order(1, 0.6), "armL,torso,prop,armR,head");
		eq("folder before its first key holds the first key", order(0, 0.2), "armL,armR,prop,torso,head");
		eq("folder after the skeleton key", order(0, 0.6), "armL,armR,prop,torso,head");
		eq("folder within the skeleton key's places", order(0, 1.1), "head,armL,armR,prop,torso");
		fk.setToSetupPose();
		Animations.apply(fk, fdoc.animations[1], 0, 0.4);
		eq("folder: alpha < 0.5 ignored", [for (s in fk.drawOrder) s.name()].slice(0, 4).join(","), "armL,torso,prop,armR");
	}

	/** Bounding circles (docs/runtime-spec.md §8.10, §9.5). */
	static function boundingCircles() {
		var bone = (id:String, x:Float, y:Float, rot:Float, sx:Float, sy:Float) -> '{"id":"$id","name":"$id","parent":"root","x":$x,"y":$y,"rotation":$rot,"scaleX":$sx,"scaleY":$sy}';
		var slot = (id:String, b:String) -> '{"id":"$id","name":"$id","bone":"$b","color":"#ffffff","attachment":"$id","blend":"normal"}';
		var circle = (id:String, x:Float, r:Float) -> '"$id":{"$id":{"type":"boundingBox","name":"$id","vertices":[],"circle":{"x":$x,"y":0,"radius":$r}}}';
		var doc = DocumentLoader.fromJson('{"format":"openbone","version":2,"requires":["boundingCircles"],"name":"c","width":8,"height":8,"originX":0,"originY":0,"fps":30,"images":[]'
			+ ',"skeleton":{"bones":[{"id":"root","name":"root","parent":null},' + bone("b1", 100, 0, 0, 2, 2) + ',' + bone("b2", 0, 100, 90, 1, 1) + ']'
			+ ',"slots":[' + slot("poly", "root") + ',' + slot("c1", "b1") + ',' + slot("c2", "b2") + ',' + slot("zero", "root") + ']'
			+ ',"skins":[{"id":"skin_default","name":"default","attachments":{"poly":{"poly":{"type":"boundingBox","name":"poly","vertices":[-20,-20,20,-20,20,20,-20,20]}},'
			+ circle("c1", 10, 5) + ',' + circle("c2", 10, 5) + ',' + circle("zero", 0, 0) + '}}]}'
			+ ',"animations":[],"stateMachines":[]}');
		var att:BoundingBoxAttachment = cast doc.defaultSkin().get("c1", "c1");
		eq("circle: parsed radius", att.circle.radius, 5);
		eq("circle: polygon has none", (cast doc.defaultSkin().get("poly", "poly") : BoundingBoxAttachment).circle, null);
		var sk = new Skeleton(doc);
		sk.updateWorldTransform();
		var c = sk.boundingCircle(sk.findSlot("c1"), att);
		near("circle: cx", c[0], 120);
		near("circle: cy", c[1], 0);
		near("circle: r scaled by sqrt|det|", c[2], 10);
		var c2 = sk.boundingCircle(sk.findSlot("c2"), cast doc.defaultSkin().get("c2", "c2"));
		near("circle: rotated cx", c2[0], 0, 1e-9);
		near("circle: rotated cy", c2[1], 110, 1e-9);
		var b = sk.boundingBoxes();
		eq("bounds: radius 0 skipped", [for (x in b.boxes) x.slot.name()].join(","), "poly,c1,c2");
		eq("bounds: circle has no vertices", b.boxes[1].vertices.length, 0);
		ok("bounds: polygon has no circle", b.boxes[0].circle == null);
		near("bounds: circle minX", b.boxes[1].minX, 110);
		near("bounds: circle maxY", b.boxes[1].maxY, 10);
		near("bounds: overall maxY", b.maxY, 115);
		eq("contains: in circle", b.containsPoint(125, 5) == b.boxes[1], true);
		eq("contains: corner of the circle's box", b.containsPoint(129, 9), null);
		eq("contains: polygon", b.containsPoint(0, 0) == b.boxes[0], true);
		eq("segment: within the radius", b.intersectsSegment(110, 9, 130, 9) == b.boxes[1], true);
		eq("segment: box overlaps, circle not", b.intersectsSegment(128, 9, 140, 20), null);
		eq("segmentDistanceSq", SkeletonBounds.segmentDistanceSq(0, 5, -10, 0, 10, 0), 25);
		eq("segmentDistanceSq: past the end", SkeletonBounds.segmentDistanceSq(13, 4, -10, 0, 10, 0), 25);
		eq("segmentDistanceSq: point segment", SkeletonBounds.segmentDistanceSq(3, 4, 0, 0, 0, 0), 25);
		function other(box:BoundingBoxPolygon):SkeletonBounds {
			var o = new SkeletonBounds();
			o.boxes = [box];
			o.minX = box.minX;
			o.minY = box.minY;
			o.maxX = box.maxX;
			o.maxY = box.maxY;
			return o;
		}
		var s1 = sk.findSlot("c1");
		var pair = b.intersectsBounds(other(new BoundingBoxPolygon(s1, "o", [], [128, 0, 1])));
		ok("overlap: circle-circle", pair != null && pair[0] == b.boxes[1]);
		eq("overlap: circle-circle apart (boxes overlap)", b.intersectsBounds(other(new BoundingBoxPolygon(s1, "o", [], [128, 8, 1]))), null);
		pair = b.intersectsBounds(other(new BoundingBoxPolygon(s1, "o", [128, -2, 140, -2, 140, 2, 128, 2])));
		ok("overlap: circle-polygon edge", pair != null && pair[0] == b.boxes[1]);
		pair = b.intersectsBounds(other(new BoundingBoxPolygon(s1, "o", [100, -30, 140, -30, 140, 30, 100, 30])));
		ok("overlap: circle inside polygon", pair != null && pair[0] == b.boxes[1]);
		eq("overlap: circle-polygon apart", b.intersectsBounds(other(new BoundingBoxPolygon(s1, "o", [128, 8, 135, 8, 135, 15, 128, 15]))), null);
		// Listener hit test: exact circle, and the 32-point outline as the hit polygon.
		ok("hitTest: circle", sk.hitTest(s1, 125, 5));
		ok("hitTest: outside the circle", !sk.hitTest(s1, 129, 9));
		var outline = sk.hitPolygon(s1);
		eq("hitPolygon: 32 points", outline.length, 64);
		near("hitPolygon: first point", outline[0], 130, 1e-4);
		var sc2 = sk.findSlot("c2");
		sc2.attachmentName = null;
		ok("hitTest: falls back to the slot's circle", sk.hitTest(sc2, 0, 110));
		eq("bounds: no current attachment", sk.boundingBoxes().boxes.length, 2);
	}

	/** Nested skeletons (docs/runtime-spec.md §7.6): conformance/fixtures/nested.obone. */
	static function nestedSkeletons() {
		var doc = DocumentLoader.load(Platform.readBytes("../../conformance/fixtures/nested.obone"));
		eq("nested: parsed", [for (n in doc.skeleton.nested) n.name].join(","), "flag,flag/star,banner,banner/star");
		eq("nested: loop", doc.skeleton.nested[2].loop, false);
		eq("nested: speed", doc.skeleton.nested[0].speed, 1.5);
		var sk = new Skeleton(doc);
		near("nested: clock starts at offset", sk.getNestedTime("flag"), 0.2);
		sk.update(0.3);
		near("nested: clock advances by dt x speed", sk.getNestedTime("flag"), 0.65);
		near("nested: by id", sk.getNestedTime("nested_k1pk694"), 0.65);
		near("nested: other speed", sk.getNestedTime("banner"), 0.3);
		sk.update(0);
		near("nested: dt 0", sk.getNestedTime("flag"), 0.65);
		sk.setNestedTime("flag", 0.1);
		near("nested: setNestedTime", sk.getNestedTime("flag"), 0.1);
		// The flag's wave swaps cloth and pole (a draw order folder) at 0.6.
		function pose():String {
			sk.setToSetupPose();
			sk.updateWorldTransform();
			return [for (d in sk.drawList()) d.slot.name()].join(",");
		}
		var before = pose();
		ok("nested: shown, cloth before pole", before.indexOf("flag/cloth") >= 0 && before.indexOf("flag/cloth") < before.indexOf("flag/pole"));
		ok("nested: banner shown", sk.findBone("banner/root").active);
		sk.setNestedTime("flag", 0.7);
		var after = pose();
		ok("nested: clock drives the animation", after.indexOf("flag/pole") < after.indexOf("flag/cloth"));
		// Hide the flag (its host slot shows nothing): its bones, and those of the star inside it, go inactive.
		sk.setToSetupPose();
		sk.findSlot("hand").attachmentName = null;
		sk.updateWorldTransform();
		ok("nested: hidden bones", !sk.findBone("flag/root").active && !sk.findBone("flag/pole").active);
		ok("nested: inner nested hidden too", !sk.findBone("flag/star/spin").active);
		var hidden = [for (d in sk.drawList()) d.slot.name()].join(",");
		ok("nested: hidden slots not drawn (" + hidden + ")", hidden.indexOf("flag/") < 0 && hidden.indexOf("banner/cloth") >= 0);
		ok("nested: skin part untouched", sk.findBone("flag/root").skinActive);
		eq("nested: shown again", pose().indexOf("flag/pole") >= 0, true);
		ok("nested: bones active again", sk.findBone("flag/root").active);
		// setNestedAnimation.
		sk.setNestedTime("flag", 0.5);
		sk.setNestedAnimation("flag", "rest");
		eq("setNestedAnimation: short name", sk.nestedAnimations.get(0), "anim_k5osd92");
		near("setNestedAnimation: restarts", sk.getNestedTime("flag"), 0);
		sk.setNestedTime("flag", 0.5);
		sk.setNestedAnimation("flag", "flag/wave", false);
		eq("setNestedAnimation: full name", sk.nestedAnimations.get(0), "anim_762bg91");
		near("setNestedAnimation: no restart", sk.getNestedTime("flag"), 0.5);
		sk.setNestedAnimation("flag", "anim_fjko890");
		eq("setNestedAnimation: id", sk.nestedAnimations.get(0), "anim_fjko890");
		sk.setNestedAnimation("flag", null);
		ok("setNestedAnimation: null", sk.nestedAnimations.exists(0) && sk.nestedAnimations.get(0) == null);
		eq("setNestedAnimation: null holds the setup pose", pose().indexOf("flag/cloth") < pose().indexOf("flag/pole"), true);
		throwsWith("setNestedAnimation: not its animation", () -> sk.setNestedAnimation("flag", "banner/wave"),
			"\"banner/wave\" is not an animation of the nested skeleton \"flag\"");
		throwsWith("setNestedAnimation: unknown", () -> sk.setNestedAnimation("flag", "jump"), "\"jump\" is not an animation of the nested skeleton \"flag\"");
		throwsWith("nested: unknown name", () -> sk.getNestedTime("sword"),
			"Nested skeleton \"sword\" not found. Nested skeletons: flag, flag/star, banner, banner/star");
		// Save / restore the clocks and the changed animation only.
		sk.setNestedAnimation("flag", "rest");
		sk.setNestedTime("banner", 1.25);
		var st = sk.saveState();
		var saved:Array<Dynamic> = st.get("nested");
		eq("nested state: one per nested skeleton", saved.length, 4);
		eq("nested state: animation override", (saved[0] : JObject).get("animation"), "anim_k5osd92");
		eq("nested state: data's animation", (saved[2] : JObject).get("animation"), "anim_gk12ba6");
		var copy = new Skeleton(doc);
		copy.restoreState(Json.parse(Json.stringify(st)));
		near("nested restore: clock", copy.getNestedTime("banner"), 1.25);
		near("nested restore: clock 0", copy.getNestedTime("flag"), 0);
		near("nested restore: offset kept", copy.getNestedTime("flag/star"), sk.getNestedTime("flag/star"));
		eq("nested restore: override", copy.nestedAnimations.get(0), "anim_k5osd92");
		ok("nested restore: unchanged animations not overridden", !copy.nestedAnimations.exists(2));
		eq("nested restore: same pose", pose(), (() -> {
			copy.setToSetupPose();
			copy.updateWorldTransform();
			return [for (d in copy.drawList()) d.slot.name()].join(",");
		})());
		ok("nested state: none without nested skeletons", !new Skeleton(poses(false)).saveState().exists("nested"));
		// Through an instance: clone keeps the nested clocks.
		var inst = new OpenBoneInstance(doc);
		inst.play("march", true);
		for (i in 0...30)
			inst.advance(1 / 60);
		var cl = inst.clone();
		near("nested: clone clock", cl.skeleton.getNestedTime("flag"), inst.skeleton.getNestedTime("flag"));
		inst.advance(1 / 60);
		cl.advance(1 / 60);
		eq("nested: clone frame", frame(cl), frame(inst));
	}

	/** World tip of a base -> upper -> lower arm, with two-bone IK to `goal` unless it is null. */
	static function armTip(base:String, upper:String, lower:String, goal:Array<Float>, ik = ""):Array<Float> {
		var bones = '{"id":"base","name":"base","length":5$base},{"id":"upper","name":"upper","parent":"base","length":10$upper},'
			+ '{"id":"lower","name":"lower","parent":"upper","x":10,"length":10$lower}';
		var constraints = "";
		if (goal != null) {
			bones += ',{"id":"goal","name":"goal","length":0,"x":${goal[0]},"y":${goal[1]}}';
			constraints = '{"id":"ik","name":"ik","bones":["upper","lower"],"target":"goal","mix":1$ik}';
		}
		var sk = new Skeleton(DocumentLoader.fromJson('{"format":"openbone","version":1,"name":"arm","width":8,"height":8,"skeleton":{"bones":[$bones],"slots":[],"skins":[],"ik":[$constraints]},"animations":[]}'));
		sk.setToSetupPose();
		sk.updateWorldTransform();
		var b = sk.findBone("lower");
		return [b.world.applyX(b.data.length, 0), b.world.applyY(b.data.length, 0)];
	}

	/** Two-bone IK with uneven scale (docs/runtime-spec.md §7.1 "Uneven arms", packages/runtime/test/uneven-ik.test.ts). */
	static function unevenIk() {
		for (bend in ["true", "false"]) {
			var t = armTip("", ',"scaleX":2', "", [20, 10], ',"bendPositive":$bend');
			near("uneven ik: x, bend " + bend, t[0], 20, 1e-3);
			near("uneven ik: y, bend " + bend, t[1], 10, 1e-3);
		}

		// Every pose the arm can take, whatever the scale, shear and mirroring above it.
		var r = new Rng(3);
		var n = (a:Float, b:Float) -> a + r.next() * (b - a);
		for (i in 0...100) {
			var base = ',"rotation":${n(-180, 180)},"scaleX":${n(0.4, 2.5) * (r.next() < 0.3 ? -1 : 1)},"scaleY":${n(0.4, 2.5)},"shearY":${n(-25, 25)}';
			var upper = ',"scaleX":${n(0.4, 2.5)},"scaleY":${n(0.4, 2.5)},"shearX":${n(-20, 20)}';
			var lower = ',"y":${n(-3, 3)},"scaleX":${n(0.5, 2)},"shearX":${n(-20, 20)}';
			var goal = armTip(base, upper + ',"rotation":${n(-180, 180)}', lower + ',"rotation":${n(-180, 180)}', null);
			var t = armTip(base, upper, lower, goal, ',"bendPositive":${r.next() < 0.5}');
			near("uneven ik: reaches pose " + i, MathUtil.hypot(t[0] - goal[0], t[1] - goal[1]), 0, 1e-3);
		}

		var far = armTip("", ',"scaleX":2', "", [300, 0]);
		near("uneven ik: out of reach x", far[0], 40, 5e-3);
		near("uneven ik: out of reach y", far[1], 0, 5e-3);
		near("uneven ik: stretch", armTip("", ',"scaleX":2', "", [300, 0], ',"stretch":true')[0], 300, 5e-3);
	}

	/** Runtime version check (docs/runtime-spec.md §2 step 1, core/requirements.ts). */
	static function versionCheck() {
		var doc = (head:String) -> '{"format":"openbone",' + head + ',"name":"v","width":8,"height":8,"skeleton":{"bones":[],"slots":[],"skins":[]},"animations":[]}';
		throwsWith("version 3", () -> DocumentLoader.fromJson(doc('"version":3')),
			"This OpenBone runtime is too old for this file (format version 3; it reads up to 2). Update the OpenBone runtime.");
		throwsWith("unknown features", () -> DocumentLoader.fromJson(doc('"version":2,"requires":["nestedSkeletons","teleport",5,"warp"]')),
			"This OpenBone runtime is too old for this file: it uses teleport, warp. Update the OpenBone runtime.");
		var d = DocumentLoader.fromJson(doc('"version":2,"requires":["drawOrderFolders","boundingCircles","nestedSkeletons",7]'));
		eq("known features load", d.requires.join(","), "drawOrderFolders,boundingCircles,nestedSkeletons");
		eq("version 2", d.version, 2);
		eq("version 1 still loads", DocumentLoader.fromJson(doc('"version":1')).requires.length, 0);
		eq("known features", DocumentLoader.KNOWN_FEATURES.join(","),
			"inverseClipping,vertexColors,skinKeys,attachmentFades,drawOrderFolders,boundingCircles,nestedSkeletons,skinSets,outlines,delayedTimelines,stretchInherit,influenceDeforms");
		// The binary loader decodes to the same tree and runs the same check.
		throwsWith("binary tree", () -> DocumentLoader.fromTree(Json.parse(doc('"version":2,"requires":["x"]'))), "it uses x.");
	}

	static function jsNumberStrings() {
		eq("String(0.1)", JsNum.toString(0.1), "0.1");
		eq("String(0.1+0.2)", JsNum.toString(0.1 + 0.2), "0.30000000000000004");
		eq("String(1e21)", JsNum.toString(1e21), "1e+21");
		eq("String(123456789012345678901)", JsNum.toString(123456789012345678901.0), "123456789012345680000");
		eq("String(1e-7)", JsNum.toString(1e-7), "1e-7");
		eq("String(1e-6)", JsNum.toString(1e-6), "0.000001");
		eq("String(-2.5)", JsNum.toString(-2.5), "-2.5");
		eq("String(5e-324)", JsNum.toString(5e-324), "5e-324");
		eq("(2.5).toFixed(0)", JsNum.toFixed(2.5, 0), "3");
		eq("(1.005+1e-12).toFixed(2)", JsNum.toFixed(1.005 + 1e-12, 2), "1.01");
		eq("(1.005).toFixed(2)", JsNum.toFixed(1.005, 2), "1.00"); // 1.005 is 1.00499999… in binary
		eq("(-0.0001).toFixed(2)", JsNum.toFixed(-0.0001, 2), "-0.00");
		eq("(0.035).toFixed(2)", JsNum.toFixed(0.035, 2), "0.04");
		eq("Number(f32(0.42).toPrecision(7))", JsNum.roundPrecision(JsNum.f32(0.42), 7), 0.42);
		eq("fround(0.1)", JsNum.f32(0.1), 0.10000000149011612);
		eq("fround(16777217)", JsNum.f32(16777217), 16777216);
		eq("fround(16777219)", JsNum.f32(16777219), 16777220); // tie to even
		eq("fround(3.5e38)", JsNum.f32(3.5e38), Math.POSITIVE_INFINITY);
		eq("float bits 0x3f800001", JsNum.floatFromBits(0x3f800001), 1.0000001192092896);
		eq("Number('0x1f')", JsNum.parse("0x1f"), 31);
		eq("Number(' 12 ')", JsNum.parse(" 12 "), 12);
		eq("Number('1e')", Math.isNaN(JsNum.parse("1e")), true);
		eq("Number('')", JsNum.parse(""), 0);
		eq("Math.round(-2.5)", JsNum.round(-2.5), -2);
	}

	static function templates() {
		var v = new Map<String, Dynamic>();
		v.set("m", 2.349);
		v.set("n", 12345.5);
		v.set("s", "hi");
		v.set("b", true);
		var get = (k:String) -> v.get(k);
		eq("{m:0.00}x", Template.format("{m:0.00}x", get), "2.35x");
		eq("{n:$#,##0.00}", Template.format("{n:$#,##0.00}", get), "$12,345.50");
		eq("{m:+0%}", Template.format("{m:+0%}", get), "+235%");
		eq("plain values", Template.format("{s} {b} {missing} {{", get), "hi true {missing} {");
		eq("}} and {a:{", Template.format("}} {m:{x} }", get), "} {m:{x} }");
		eq("#.##", Template.formatNumber(0.349, "#.##"), ".35");
		eq("#,##0 of a million", Template.formatNumber(1234567.891, "#,##0"), "1,234,568");
		eq("-0.00 sign", Template.formatNumber(-0.001, "0.00"), "0.00");
		eq("no digits pattern", Template.formatNumber(5, "abc"), "5abc");
		eq("plain(1/3)", Template.plain(1.0 / 3), "0.333333");
	}

	static function rngMatchesMulberry32() {
		// Values printed by the TypeScript Rng(1) / hashString.
		var r = new Rng(1);
		eq("rng 1", r.next(), 0.6270739405881613);
		eq("rng 2", r.next(), 0.002735721180215478);
		var h = ParticleEmitter.hashString("fx");
		eq("fnv1a fx", h < 0 ? h + 4294967296.0 : h, 0x4d22c733);
		eq("ToInt32(2^32 + 5)", ParticleEmitter.toInt32(4294967301.0), 5);
		eq("ToInt32(-1.5)", ParticleEmitter.toInt32(-1.5), -1);
	}

	static function earcutSquareAndConcave() {
		eq("earcut square", Json.stringify(Earcut.triangulate([0, 0, 10, 0, 10, 10, 0, 10])), "[2,3,0,2,0,1]");
		eq("earcut quad", Json.stringify(Earcut.triangulate([10, 0, 0, 50, 60, 60, 70, 10])), "[1,0,3,1,3,2]");
	}

	static function angles() {
		eq("wrapDeg(540)", MathUtil.wrapDeg(540), 180);
		eq("wrapDeg(-180)", MathUtil.wrapDeg(-180), 180);
		eq("wrapDeg(-190)", MathUtil.wrapDeg(-190), 170);
		eq("parseHex(#f80)", Json.stringify(MathUtil.parseHex("#f80")), Json.stringify([1, 136 / 255, 0, 1]));
	}

	/** .obonb decoding (float32 → 7 significant digits) matches deserializeBinary in the TypeScript core. */
	static function binaryDocumentsDecodeLikeTypeScript() {
		for (name in ["transforms", "walker"]) {
			var bytes = Platform.readBytes("test/data/" + name + ".obonb");
			var mine:Dynamic = DocumentLoader.decodeBinary(bytes);
			var ts:Dynamic = Json.parse(Platform.readText("test/data/" + name + ".decoded.json"));
			var n = sameTree(name, mine, ts);
			eq(name + " values compared > 100", n > 100, true);
			var doc = DocumentLoader.load(bytes);
			var inst = new OpenBoneInstance(doc);
			inst.play(doc.animations[0].name, true);
			for (i in 0...30)
				inst.advance(1 / 60.0);
			eq(name + " draws", inst.drawList().length > 0, true);
		}
	}

	/** Document fonts load from .obone and .obonb alike, and match by family (any case) and closest weight. */
	static function documentFonts() {
		for (file in ["fonts.obone", "fonts.obonb"]) {
			var doc = DocumentLoader.load(Platform.readBytes("test/data/" + file));
			eq(file + " fonts", doc.fonts.length, 3);
			var regular = doc.fonts[0], bold = doc.fonts[1], light = doc.fonts[2];
			eq(file + " id", regular.id, "f1");
			eq(file + " name", regular.name, "Brand Regular");
			eq(file + " family", regular.family, "Brand Sans");
			eq(file + " data src", regular.src, "data:font/ttf;base64,AAEAAAALAIAAAwAw");
			eq(file + " default weight", regular.weight, 400);
			eq(file + " default style", regular.style, "normal");
			eq(file + " path src", bold.src, "fonts/BrandSans-Bold.ttf");
			eq(file + " weight", bold.weight, 700);
			eq(file + " italic weight", light.weight, 300);
			eq(file + " style", light.style, "italic");
			eq(file + " match 400", doc.findFont("brand sans", 400) == regular, true);
			eq(file + " match 500", doc.findFont(" BRAND SANS ", 500) == regular, true);
			eq(file + " match 600", doc.findFont("Brand Sans", 600) == bold, true);
			eq(file + " match 900", doc.findFont("Brand Sans", 900) == bold, true);
			eq(file + " match 100", doc.findFont("Brand Sans", 100) == light, true);
			eq(file + " other family", doc.findFont("Georgia", 400) == null, true);
		}
		eq("no fonts", DocumentLoader.fromJson('{"format":"openbone","version":1}').fonts.length, 0);
	}

	static function textureDoc(extra:String, atlas:String) {
		return DocumentLoader.fromJson('{"format":"openbone","version":1,"name":"t","width":8,"height":8,"originX":0,"originY":0,"background":null,"fps":30'
			+ extra
			+ ',"images":[{"id":"img","name":"a","src":"a.png","width":4,"height":4}]'
			+ ',"atlas":{"pages":[{"id":"pg","name":"p","src":"p.png","width":8,"height":8}],"regions":[]'
			+ atlas
			+ '},"skeleton":{"bones":[],"slots":[],"skins":[]},"animations":[],"stateMachines":[]}');
	}

	/** textureFilter: "nearest" covers images and atlas pages; an atlas's own filters win for its pages. */
	static function textureFilter() {
		var smooth = textureDoc("", "");
		eq("absent textureFilter", smooth.textureFilter, "linear");
		eq("absent: image smooth", smooth.textureSampling("img").nearest, false);
		eq("absent: page smooth", smooth.textureSampling("pg").nearest, false);
		var pixel = textureDoc(',"textureFilter":"nearest"', "");
		eq("nearest textureFilter", pixel.textureFilter, "nearest");
		eq("nearest: image", pixel.textureSampling("img").nearest, true);
		eq("nearest: page", pixel.textureSampling("pg").nearest, true);
		eq("nearest: page min", pixel.textureSampling("pg").min, "nearest");
		var own = textureDoc(',"textureFilter":"nearest"', ',"filterMin":"mipmapLinearLinear","filterMag":"linear","wrapX":"repeat"');
		eq("atlas filterMin", own.atlas.filterMin, "mipmapLinearLinear");
		eq("atlas filters: page smooth", own.textureSampling("pg").nearest, false);
		eq("atlas filters: mipmaps", own.textureSampling("pg").mipmaps, true);
		eq("atlas filters: wrapX", own.textureSampling("pg").wrapX, "repeat");
		eq("atlas filters: wrapY", own.textureSampling("pg").wrapY, "clamp");
		eq("atlas filters: image nearest", own.textureSampling("img").nearest, true);
		eq("wrap only: nearest", textureDoc(',"textureFilter":"nearest"', ',"wrapY":"repeat"').textureSampling("pg").nearest, true);
		var magOnly = textureDoc("", ',"filterMag":"nearest"');
		eq("filterMag nearest: page", magOnly.textureSampling("pg").nearest, true);
		eq("filterMag nearest: min", magOnly.textureSampling("pg").min, "linear");
		eq("filterMag nearest: image", magOnly.textureSampling("img").nearest, false);
	}

	/** setMute listener actions: parsing (null bus = master, missing muted = toggle) and AudioDirector overrides. */
	static function setMuteOverridesTheDocumentMix() {
		var doc = DocumentLoader.fromJson('{"format":"openbone","version":1,"skeleton":{"bones":[],"slots":[]},'
			+ '"audio":{"master":1,"muted":false,"assets":[],"sounds":[],"buses":[{"id":"bus_a","name":"A","volume":0.5,"muted":true}]},'
			+ '"stateMachines":[{"id":"sm","name":"sm","inputs":[],"layers":[],"listeners":[{"id":"l","name":"l","event":"click","actions":['
			+ '{"type":"setMute","bus":"bus_a","muted":false},{"type":"setMute","bus":null,"muted":"toggle"},{"type":"setMute"},{"type":"futureThing"}]}]}]}');
		var acts = doc.stateMachines[0].listeners[0].actions;
		eq("setMute actions parsed", acts.length, 4);
		eq("setMute bus", acts[0].bus, "bus_a");
		eq("setMute muted false", acts[0].muted, false);
		eq("setMute null bus = master", acts[1].bus, null);
		eq("setMute \"toggle\" = null", acts[1].muted, null);
		eq("setMute missing muted = null", acts[2].muted, null);
		eq("unknown action kept as its type", acts[3].type, "futureThing");
		var got:Array<String> = [];
		var dir = new AudioDirector(doc, c -> got.push(Json.stringify(c.toObject())));
		eq("document-muted bus", dir.isMuted("bus_a"), true);
		eq("master from document", dir.isMuted(null), false);
		eq("unknown bus", dir.isMuted("nope"), false);
		eq("toggle a document-muted bus", dir.setMute("bus_a", null), false);
		eq("override wins", dir.isMuted("bus_a"), false);
		eq("mute master", dir.setMute(null, true), true);
		eq("toggle master", dir.setMute(null, null), false);
		eq("mix commands", got.join(","),
			'{"type":"mix","bus":"bus_a","muted":false},{"type":"mix","bus":null,"muted":true},{"type":"mix","bus":null,"muted":false}');
	}

	static function sameTree(path:String, mine:Dynamic, ts:Dynamic):Int {
		if (Std.isOfType(mine, JObject)) {
			var m:JObject = mine;
			if (!Std.isOfType(ts, JObject)) {
				eq(path + " object", false, true);
				return 0;
			}
			var t:JObject = ts;
			var n = 0;
			for (k in m.keys) {
				if (!t.exists(k)) {
					eq(path + "." + k + " present in TypeScript decode", false, true);
					continue;
				}
				n += sameTree(path + "." + k, m.get(k), t.get(k));
			}
			return n;
		}
		if (Std.isOfType(mine, Array)) {
			var m:Array<Dynamic> = mine, t:Array<Dynamic> = ts;
			if (m.length != t.length) {
				eq(path + " length", m.length, t.length);
				return 0;
			}
			var n = 0;
			for (i in 0...m.length)
				n += sameTree(path + "[" + i + "]", m[i], t[i]);
			return n;
		}
		checks++;
		var same = mine == ts || (JsNum.isNum(mine) && JsNum.isNum(ts) && (mine : Float) == (ts : Float));
		if (!same)
			failures.push(path + ": got " + Std.string(mine) + " expected " + Std.string(ts));
		return 1;
	}

	// Additive animation tracks (spec §6). layers: hip > torso > arm; walk keys hip x, torso and arm rotation; breathe
	// keys torso rotation and scaleY, arm rotation and the chest colour; recoil keys torso rotation, hip x and the arm's
	// inherit mode.
	static function additiveTracks() {
		var doc = DocumentLoader.load(Platform.readBytes("../../conformance/fixtures/layers.obone"));
		var names = ["hip", "torso", "arm"];
		function pose(inst:OpenBoneInstance):Array<Float> {
			var out:Array<Float> = [];
			for (n in names) {
				var b = inst.skeleton.findBone(n);
				out = out.concat([b.x, b.y, b.rotation, b.scaleX, b.scaleY]);
			}
			return out;
		}
		function setup(inst:OpenBoneInstance):Array<Float> {
			var out:Array<Float> = [];
			for (n in names) {
				var d = inst.skeleton.findBone(n).data;
				out = out.concat([d.x, d.y, d.rotation, d.scaleX, d.scaleY]);
			}
			return out;
		}
		function alone(anim:String, t:Float):OpenBoneInstance {
			var inst = new OpenBoneInstance(doc);
			inst.play(anim, true);
			inst.advance(0);
			inst.advance(t);
			return inst;
		}

		// The track adds its change from the setup pose to the tracks below; the chest colour blends in fully.
		var inst = new OpenBoneInstance(doc);
		inst.animationState.setAnimation(0, "walk", true, 0);
		inst.animationState.setAnimation(1, "breathe", true, 0).additive = true;
		inst.advance(0);
		inst.advance(0.4);
		var breathe = alone("breathe", 0.4);
		var w = pose(alone("walk", 0.4)), b = pose(breathe), s0 = setup(inst), got = pose(inst);
		for (k in 0...got.length)
			near("additive: adds its change " + k, got[k], w[k] + (b[k] - s0[k]));
		eq("additive: colour blends in", inst.skeleton.slots[0].color.join(","), breathe.skeleton.slots[0].color.join(","));

		// alpha scales the added change.
		function torsoAt(alpha:Float) {
			var i = new OpenBoneInstance(doc);
			i.animationState.setAnimation(0, "walk", true, 0);
			var e = i.animationState.setAnimation(1, "breathe", true, 0);
			e.additive = true;
			e.alpha = alpha;
			i.advance(0);
			i.advance(0.6);
			return i.skeleton.findBone("torso");
		}
		var full = torsoAt(1), half = torsoAt(0.5), walk = alone("walk", 0.6).skeleton.findBone("torso");
		near("additive: alpha scales rotation", half.rotation - walk.rotation, (full.rotation - walk.rotation) / 2);
		near("additive: alpha scales scaleY", half.scaleY - walk.scaleY, (full.scaleY - walk.scaleY) / 2);

		// Over nothing it poses like the animation alone.
		var only = new OpenBoneInstance(doc);
		only.animationState.setAnimation(0, "breathe", true, 0).additive = true;
		only.advance(0);
		only.advance(0.3);
		var want = pose(alone("breathe", 0.3)), gotOnly = pose(only);
		for (k in 0...want.length)
			near("additive: over nothing " + k, gotOnly[k], want[k]);

		// A fade between additive entries: no pop at the start, ends on the new one.
		var f = new OpenBoneInstance(doc);
		f.animationState.setAnimation(0, "walk", true, 0);
		f.animationState.setAnimation(1, "breathe", true, 0).additive = true;
		f.advance(0);
		f.advance(0.5);
		var before = pose(f);
		f.animationState.setAnimation(1, "recoil", false, 0.2).additive = true;
		f.advance(0);
		var atStart = pose(f);
		for (k in 0...before.length)
			near("additive: fade starts without a pop " + k, atStart[k], before[k]);
		f.advance(0.3);
		var fw = pose(alone("walk", 0.8)), fr = pose(alone("recoil", 0.3)), fs = setup(f), fg = pose(f);
		for (k in 0...fg.length)
			near("additive: fade ends on the new entry " + k, fg[k], fw[k] + (fr[k] - fs[k]), 1e-5);

		// An inherit key switches the mode only from a half-mixed entry.
		function armInherit(alpha:Float):Inherit {
			var i = new OpenBoneInstance(doc);
			i.animationState.setAnimation(0, "walk", true, 0);
			var e = i.animationState.setAnimation(1, "recoil", false, 0);
			e.additive = true;
			e.alpha = alpha;
			i.advance(0);
			i.advance(0.2);
			return i.skeleton.findBone("arm").inherit;
		}
		ok("additive: inherit key at alpha 1", armInherit(1) == Inherit.NoRotation);
		ok("additive: inherit key below half", armInherit(0.4) == Inherit.Normal);

		// Kept by saveState / restoreState.
		var a = new OpenBoneInstance(doc);
		a.animationState.setAnimation(0, "walk", true, 0);
		a.animationState.setAnimation(1, "breathe", true, 0).additive = true;
		a.advance(0);
		a.advance(0.7);
		var st = a.saveStateJson();
		ok("additive: saved", st.indexOf('"additive":true') >= 0);
		var r = new OpenBoneInstance(doc);
		r.restoreState(st);
		for (_ in 0...30) {
			a.advance(1 / 60);
			r.advance(1 / 60);
		}
		eq("additive: restored", pose(r).join(","), pose(a).join(","));
	}

	// Skin sets (spec §8.1). skinSets: hat (head, feather on the plume slot, skin bone plume), coat (cloak), gold (head);
	// sets outfit = hat + coat, parade = hat + gold.
	static function skinSets() {
		var doc = DocumentLoader.load(Platform.readBytes("../../conformance/fixtures/skinSets.obone"));
		eq("skin sets: parsed", doc.skeleton.skinSets.length, 2);
		var parade = doc.findSkin("parade"), hat = doc.findSkin("hat"), gold = doc.findSkin("gold");
		eq("skin sets: by name", parade.id, doc.skeleton.skinSets[1].id);
		ok("skin sets: by id, cached", doc.findSkin(doc.skeleton.skinSets[1].id) == parade);
		var head = [for (s in doc.skeleton.slots) if (s.name == "head") s.id][0];
		var plume = [for (s in doc.skeleton.slots) if (s.name == "plume") s.id][0];
		ok("skin sets: a later skin wins", parade.attachments.get(head).get("head") == gold.attachments.get(head).get("head"));
		ok("skin sets: earlier skin's others stay", parade.attachments.get(plume).get("feather") == hat.attachments.get(plume).get("feather"));
		eq("skin sets: bones union", parade.bones.join(","), hat.bones.join(","));
		ok("skin sets: unknown", doc.findSkin("nope") == null);
		var inst = new OpenBoneInstance(doc);
		inst.skeleton.setSkin("parade");
		inst.advance(0);
		ok("skin sets: skin bones active", inst.skeleton.findBone("plume").active);
		var st = inst.saveStateJson();
		ok("skin sets: saved as the set id", st.indexOf('"skin":"' + parade.id + '"') >= 0);
		var copy = new OpenBoneInstance(doc);
		copy.restoreState(st);
		ok("skin sets: restored", copy.skeleton.skin == parade);
	}
}
