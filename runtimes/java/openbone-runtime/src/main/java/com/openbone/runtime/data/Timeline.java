package com.openbone.runtime.data;

/** Keys for one property of one target ("bone", "slot", "ik", "transform", "path", "physics", "sequence", "particles", "deform", "drawOrder"). */
public class Timeline {
  public String target, id, property;
  /** Attachment name for deform and sequence timelines. */
  public String attachment;
  /** Deform timelines: an offset per bone influence ({@code layout: "influences"}) instead of one per vertex. */
  public boolean influences;
  /** Does nothing before its first key (the value under it shows) instead of holding that key's value from time 0. */
  public boolean delayed;
  public Key[] keys = new Key[0];
  /** A draw order folder's slot ids (a {@code drawOrder} timeline that reorders only these slots), else null. */
  public String[] slots;
}
