package openbone;

import openbone.data.Model;

/** A slot: what a bone shows (attachment), its tint and per-attachment deform / sequence state. */
class Slot {
	public final data:SlotData;
	public final bone:Bone;

	/** RGBA tint (0..1, not premultiplied). */
	public var color:Array<Float> = [1, 1, 1, 1];

	/** Two-colour tint dark colour (alpha unused), or null. */
	public var dark:Array<Float>;

	public var attachmentName:String;

	/**
	 * Attachment fade (a keyed `fade`): the attachment fading out (null: none, fading in from nothing), and how far the
	 * fade is (0..1; 1 = no fade). While it runs, the old attachment is drawn under the shown one; reset by setToSetupPose.
	 */
	public var fadeFrom:String = null;

	public var fadeProgress = 1.0;

	/** Mesh/path deform offsets by attachment name. */
	public final deform:Map<String, Array<Float>> = new Map();

	/** Deform offsets per bone influence (timelines with `layout: "influences"`), added on top of `deform`. */
	public final deformInfluences:Map<String, Array<Float>> = new Map();

	/** Keyed sequence frame counters by attachment name. */
	public final sequenceFrames:Map<String, Float> = new Map();

	public function new(data:SlotData, bone:Bone) {
		this.data = data;
		this.bone = bone;
		setToSetupPose();
	}

	public inline function name():String {
		return data.name;
	}

	public function setToSetupPose():Void {
		color = MathUtil.parseHex(data.color);
		dark = data.dark != null ? MathUtil.parseHex(data.dark) : null;
		attachmentName = data.attachment;
		fadeFrom = null;
		fadeProgress = 1;
		deform.clear();
		deformInfluences.clear();
		sequenceFrames.clear();
	}

	public function toString():String {
		return data.name;
	}
}
