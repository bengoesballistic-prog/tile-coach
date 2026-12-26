"""What the namer can answer, in the order of src/camera/types.ts, and where the training material lies."""
import os, sys

ROOT = os.environ.get('TC_SCRATCH') or sys.exit('Set TC_SCRATCH to a folder outside the project')
WORK = ROOT + '/camera-work'
DATA = ROOT + '/ds/mahjong-dataset'                          # MIT license
CC0 = ROOT + '/ds/riichi-mahjong-tiles/Export'               # public domain

FLOWER, JOKER, RED_FIVE, NOTHING, ANSWERS = 34, 35, 36, 39, 40
NAMES = [f'{n}{s}' for s in 'msp' for n in range(1, 10)] + ['E', 'S', 'W', 'N', 'R', 'G', 'B', 'f', 'j', '0m', '0s', '0p', '?']
KIND = {n: i for i, n in enumerate(NAMES)}
KIND.update(x=NOTHING)
BIRD, WHITE = KIND['1s'], KIND['B']

# These look the same upside down. The red dragon nearly does, so it is kept out of both lists.
TURNABLE = {KIND[n] for n in ('2s', '4s', '5s', '6s', '8s', '9s', '1p', '2p', '3p', '4p', '5p', '8p', '9p', 'B', '0s', '0p')}
EITHER = {KIND['R']}
# These still make sense when lying on their side, so a sideways one is no proof of a bad cut.
SIDEWAYS = {KIND[n] for n in ('1p', '3p', '4p', '5p', '9p', 'B', '0p')}

LOOK, IW, IH = 48, 32, 44                                    # numbers in a look; the network's picture
TW, TH = 64, 88                                              # size of a face in the bank, twice the network's
