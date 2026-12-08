from flask import Blueprint, render_template
from catalog import specimens, rock_families

guide = Blueprint('guide', __name__)

@guide.get('/collection')
def collection():
    return render_template('collection.html', rocks=specimens())

@guide.get('/families')
def families():
    return render_template('families.html', families=rock_families())
