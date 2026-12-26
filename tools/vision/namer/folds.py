"""Folds hold out whole families of tile designs.

Several of the dataset's photo sets show the same or nearly the same design (for example sets 6, 7 and the
untagged U6 share the owl and the plus-shaped dots), so splitting by photo alone would still test on designs
seen in training. Families were grouped by eye before any training.
"""
FOLDS = {
    'A': ('brush HK, ivory', ['S2', 'S10', 'S13', 'U3', 'U7']),
    'B': ('bold HK, black green red', ['S3', 'S8', 'U2', 'U4']),
    'C': ('American, crane and dragons', ['S4', 'S5', 'U1']),
    'D': ('owl and plus dots', ['S6', 'S7', 'U6']),
    'E': ('blue green red HK, own photos', ['S1', 'S9', 'S12']),
    'F': ('vintage peacock, public domain', ['S11', 'U5', 'CC0']),
}


def base(name):
    return str(name).split('+')[0]
