package com.openbone.runtime.data;

/** An outline and/or glow behind the slots after it in draw order, through {@link #end} (null = all of them). */
public class OutlineAttachment extends Attachment {
  /** Outline colour, multiplied with the slot colour. */
  public String color = "#000000";
  /** Thickness in slot-bone units; 0 for a glow only. */
  public double width;
  /** How far the glow reaches past the outline; 0 = none. */
  public double glow;
  /** Glow colour, or null for {@link #color}. */
  public String glowColor;
  public String end;
  /** Outline only these slots (ids), as one group; null = every slot in the range. */
  public java.util.List<String> slots;

  public OutlineAttachment() {
    super("outline");
  }
}
