package com.openbone.runtime;

import com.openbone.runtime.data.SlotData;
import java.util.HashMap;
import java.util.Map;

/** A slot: what a bone shows (attachment), its tint and per-attachment deform / sequence state. */
public final class Slot {
  public final SlotData data;
  public final Bone bone;
  /** RGBA tint (0..1, not premultiplied). */
  public double[] color = {1, 1, 1, 1};
  /** Two-colour tint dark colour (alpha unused), or null. */
  public double[] dark;
  public String attachmentName;
  /**
   * Attachment fade (a keyed {@code fade}): the attachment fading out (null: none, fading in from nothing), and how far
   * the fade is (0..1; 1 = no fade). While it runs, the old attachment is drawn under the shown one; reset by
   * {@link #setToSetupPose}.
   */
  public String fadeFrom;
  public double fadeProgress = 1;
  /** Mesh/path deform offsets by attachment name. */
  public final Map<String, double[]> deform = new HashMap<>();
  /** Deform offsets per bone influence (timelines with {@code layout: "influences"}), added on top of {@link #deform}. */
  public final Map<String, double[]> deformInfluences = new HashMap<>();
  /** Keyed sequence frame counters by attachment name. */
  public final Map<String, Double> sequenceFrames = new HashMap<>();

  public Slot(SlotData data, Bone bone) {
    this.data = data;
    this.bone = bone;
    setToSetupPose();
  }

  public String name() {
    return data.name;
  }

  public void setToSetupPose() {
    color = MathUtil.parseHex(data.color);
    dark = data.dark != null ? MathUtil.parseHex(data.dark) : null;
    attachmentName = data.attachment;
    fadeFrom = null;
    fadeProgress = 1;
    deform.clear();
    deformInfluences.clear();
    sequenceFrames.clear();
  }

  @Override
  public String toString() {
    return data.name;
  }
}
