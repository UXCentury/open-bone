# Aster's hand-drawn effects (OpenSpriteLab)

`aster-fx.osl` is an [OpenSpriteLab](https://github.com/UXCentury/open-sprite-lab) project with the effect animations
used by `../aster.obone`: `impact` (8 frames), `bolt` (6), `flame` (8) and `slash` (6). Open it in the OpenSpriteLab
editor to change any shape, glow or frame; every shape is still parametric.

It was drawn through OpenSpriteLab's MCP server by `impact.py` and `more.py` (`osl.py` is a minimal stdio MCP client):

```bash
python3 examples/aster/openspritelab/impact.py examples/aster/openspritelab/aster-fx.osl /tmp/aster-fx
python3 examples/aster/openspritelab/more.py   examples/aster/openspritelab/aster-fx.osl /tmp/aster-fx
```

Set `OSL_MCP` to the `osl-mcp` binary if it is not next to an OpenSpriteLab checkout at the default path. The exported
frames are copied to `../../assets/eleven/aster/aster-osl-<name>_NN.png`.
